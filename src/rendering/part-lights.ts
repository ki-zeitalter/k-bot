import {
  Box3,
  Color,
  Frustum,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  Sphere,
  Vector3,
  type Camera,
  type Group,
  type Object3D,
  type Texture,
} from "three";
import { STEPS_PER_SECOND, type PartLight } from "../simulation/index.ts";

/** Maximum number of real PointLights illuminating surroundings at once; others only glow. */
const MAX_SURROUNDING_LIGHTS = 8;

/** Matches `scripts/assets/model-glow.ts` so `strength: 1` blooms cleanly above threshold 1.0. */
const EMISSIVE_INTENSITY_SCALE = 2.5;

/** Physically-based candela scale (`decay = 2`) so a Part light visibly illuminates nearby ground. */
const POINT_LIGHT_INTENSITY_SCALE = 15;

/** Minimum height for a model-less Part light sitting on the floor plane so it still lights the floor. */
const MIN_FLOOR_LIGHT_HEIGHT = 0.25;

/** One full flash cycle lasts 1 second (60 Simulation Steps): on for the first half, off for the second. */
const FLASH_PERIOD_STEPS = STEPS_PER_SECOND;

const PART_LIGHT_HANDLE: unique symbol = Symbol("PartLightHandle");

/** Opaque handle identifying a Part registered with a `PartLightSystem`. */
export interface PartLightHandle {
  readonly [PART_LIGHT_HANDLE]: true;
}

export type LuminanceMaskBuilder = (texture: Texture) => Texture | null;

export interface PartLightSystemOptions {
  /** Adapter that turns a colored emissive texture into a tintable white-on-black mask. */
  readonly createLuminanceMask?: LuminanceMaskBuilder;
}

export interface PartLightVisual {
  /** Visual subtree attached under the Part's `Group`. */
  readonly object: Object3D;
  /** When true, leaves placeholder emissive materials untouched. */
  readonly isPlaceholder?: boolean;
}

export interface PartLightSystem {
  /** Registers a newly mounted Part, cloning any glowing materials unless it is a placeholder. */
  addPart(group: Group, visual?: PartLightVisual): PartLightHandle;
  /** Records the Part's current light state and visibility for the next `update` pass. */
  setPartLight(
    handle: PartLightHandle,
    light: PartLight | null,
    visible: boolean,
  ): void;
  /** Unregisters a Part and disposes its cloned glowing materials. */
  removePart(handle: PartLightHandle): void;
  /**
   * Updates all glowing materials and assigns pooled PointLights in a single pass.
   * Callers must update the root scene graph's world matrices (e.g. `root.updateMatrixWorld(true)`) beforehand.
   */
  update(effectiveStep: number, camera: Camera, focusPoint: Vector3): void;
  /** Disposes remaining cloned materials, pooled lights, and cached luminance masks. */
  dispose(): void;
}

interface GlowingMaterialHandle {
  readonly material: MeshStandardMaterial;
  readonly originalEmissive: Color;
  readonly originalEmissiveMap: Texture | null;
  readonly originalEmissiveIntensity: number;
  readonly maskTexture: Texture | null;
}

interface PartLightRecord {
  readonly group: Group;
  readonly glowingMaterials: readonly GlowingMaterialHandle[];
  /** Local-space offset inside the Part where its surrounding PointLight originates. */
  readonly lightOffset: Vector3;
  readonly hasModel: boolean;
  /** True once this Part has had a PartLight, so switching it to `null` darkens its glow. */
  controlled: boolean;
  light: PartLight | null;
  visible: boolean;
}

interface SurroundingLightCandidate {
  readonly worldPosition: Vector3;
  readonly color: string;
  readonly strength: number;
  readonly range: number;
}

function isGlowingMaterial(material: MeshStandardMaterial): boolean {
  return (
    material.emissiveMap !== null ||
    material.emissive.r > 0 ||
    material.emissive.g > 0 ||
    material.emissive.b > 0
  );
}

/** Deterministic flash phase from Simulation Steps (on for the first half of each 1 s cycle). */
function isFlashOn(effectiveStep: number): boolean {
  const phase =
    ((effectiveStep % FLASH_PERIOD_STEPS) + FLASH_PERIOD_STEPS) %
    FLASH_PERIOD_STEPS;
  return phase < FLASH_PERIOD_STEPS / 2;
}

function effectiveLightStrength(light: PartLight, flashOn: boolean): number {
  if (light.flashing && !flashOn) return 0;
  return light.strength;
}

function computeLocalLightOffset(group: Group, visual: Object3D): Vector3 {
  group.updateWorldMatrix(true, true);
  const box = new Box3().setFromObject(visual);
  return box.isEmpty()
    ? new Vector3(0, 0, 0)
    : group.worldToLocal(box.getCenter(new Vector3()));
}

function computeLightWorldPosition(record: PartLightRecord): Vector3 {
  const worldPosition = record.lightOffset
    .clone()
    .applyMatrix4(record.group.matrixWorld);
  if (!record.hasModel && worldPosition.y < MIN_FLOOR_LIGHT_HEIGHT) {
    worldPosition.y = MIN_FLOOR_LIGHT_HEIGHT;
  }
  return worldPosition;
}

function applyRecordGlow(record: PartLightRecord, flashOn: boolean): void {
  if (record.glowingMaterials.length === 0) return;

  const { light } = record;
  if (light === null) {
    for (const handle of record.glowingMaterials) {
      if (record.controlled) {
        handle.material.emissiveIntensity = 0;
      } else {
        handle.material.emissive.copy(handle.originalEmissive);
        handle.material.emissiveMap = handle.originalEmissiveMap;
        handle.material.emissiveIntensity = handle.originalEmissiveIntensity;
      }
    }
    return;
  }

  const strength = effectiveLightStrength(light, flashOn);
  for (const handle of record.glowingMaterials) {
    handle.material.emissive.set(light.color);
    handle.material.emissiveMap = handle.maskTexture;
    handle.material.emissiveIntensity = strength * EMISSIVE_INTENSITY_SCALE;
  }
}

function disposeRecordMaterials(record: PartLightRecord): void {
  for (const handle of record.glowingMaterials) {
    handle.material.dispose();
  }
}

/** Owns per-Mission glowing mask textures and the pooled PointLights attached to the Mission root. */
export function createPartLightSystem(
  root: Group,
  options?: PartLightSystemOptions,
): PartLightSystem {
  const createLuminanceMask = options?.createLuminanceMask;
  const lights: PointLight[] = [];
  for (let i = 0; i < MAX_SURROUNDING_LIGHTS; i++) {
    const light = new PointLight(0xffffff, 0, 0.01, 2);
    light.castShadow = false;
    root.add(light);
    lights.push(light);
  }

  const parts = new Map<PartLightHandle, PartLightRecord>();
  const maskCache = new Map<Texture, Texture>();
  const createdMasks: Texture[] = [];
  const frustum = new Frustum();
  const projectionView = new Matrix4();
  const sphere = new Sphere();

  function getLuminanceMask(texture: Texture): Texture {
    const cached = maskCache.get(texture);
    if (cached) return cached;
    const built = createLuminanceMask?.(texture) ?? null;
    if (!built) {
      maskCache.set(texture, texture);
      return texture;
    }
    maskCache.set(texture, built);
    if (built !== texture) createdMasks.push(built);
    return built;
  }

  return {
    addPart(group, visual) {
      const handle: PartLightHandle = { [PART_LIGHT_HANDLE]: true };

      if (!visual) {
        parts.set(handle, {
          group,
          glowingMaterials: [],
          lightOffset: new Vector3(0, 0, 0),
          hasModel: false,
          controlled: false,
          light: null,
          visible: true,
        });
        return handle;
      }

      const { object, isPlaceholder = false } = visual;
      const glowingMaterials: GlowingMaterialHandle[] = [];
      const clonedBySource = new Map<
        MeshStandardMaterial,
        MeshStandardMaterial
      >();

      const cloneIfGlowing = (
        material: MeshStandardMaterial,
      ): MeshStandardMaterial => {
        if (!isGlowingMaterial(material)) return material;
        const existing = clonedBySource.get(material);
        if (existing) return existing;
        const copy = material.clone();
        clonedBySource.set(material, copy);
        glowingMaterials.push({
          material: copy,
          originalEmissive: copy.emissive.clone(),
          originalEmissiveMap: copy.emissiveMap,
          originalEmissiveIntensity: copy.emissiveIntensity,
          maskTexture: copy.emissiveMap
            ? getLuminanceMask(copy.emissiveMap)
            : null,
        });
        return copy;
      };

      if (!isPlaceholder) {
        object.traverse((node) => {
          if (!(node instanceof Mesh)) return;
          if (Array.isArray(node.material)) {
            node.material = node.material.map((mat) =>
              mat instanceof MeshStandardMaterial ? cloneIfGlowing(mat) : mat,
            );
          } else if (node.material instanceof MeshStandardMaterial) {
            node.material = cloneIfGlowing(node.material);
          }
        });
      }

      parts.set(handle, {
        group,
        glowingMaterials,
        lightOffset: computeLocalLightOffset(group, object),
        hasModel: true,
        controlled: false,
        light: null,
        visible: true,
      });
      return handle;
    },

    setPartLight(handle, light, visible) {
      const record = parts.get(handle);
      if (!record) return;
      record.light = light;
      record.visible = visible;
      if (light !== null) record.controlled = true;
    },

    removePart(handle) {
      const record = parts.get(handle);
      if (!record) return;
      parts.delete(handle);
      disposeRecordMaterials(record);
    },

    update(effectiveStep, camera, focusPoint) {
      const flashOn = isFlashOn(effectiveStep);
      camera.updateMatrixWorld();
      projectionView.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      );
      frustum.setFromProjectionMatrix(projectionView);

      const visible: { candidate: SurroundingLightCandidate; score: number }[] =
        [];
      for (const record of parts.values()) {
        applyRecordGlow(record, flashOn);
        if (!record.visible || !record.light) continue;
        const strength = effectiveLightStrength(record.light, flashOn);
        if (strength <= 0 || record.light.range <= 0) continue;
        const worldPosition = computeLightWorldPosition(record);
        sphere.set(worldPosition, record.light.range);
        if (!frustum.intersectsSphere(sphere)) continue;
        const distSq = worldPosition.distanceToSquared(focusPoint);
        const score =
          (strength * Math.max(1, record.light.range)) / (1 + distSq * 0.05);
        visible.push({
          candidate: {
            worldPosition,
            color: record.light.color,
            strength,
            range: record.light.range,
          },
          score,
        });
      }

      visible.sort((a, b) => b.score - a.score);

      for (let i = 0; i < lights.length; i++) {
        const poolLight = lights[i]!;
        const chosen = visible[i]?.candidate;
        if (!chosen) {
          poolLight.intensity = 0;
          continue;
        }
        poolLight.position.copy(chosen.worldPosition);
        poolLight.color.set(chosen.color);
        poolLight.distance = chosen.range;
        poolLight.intensity = chosen.strength * POINT_LIGHT_INTENSITY_SCALE;
      }
    },

    dispose() {
      for (const record of parts.values()) {
        disposeRecordMaterials(record);
      }
      parts.clear();
      for (const light of lights) {
        light.removeFromParent();
        light.dispose();
      }
      lights.length = 0;
      for (const mask of createdMasks) {
        mask.dispose();
      }
      createdMasks.length = 0;
      maskCache.clear();
    },
  };
}
