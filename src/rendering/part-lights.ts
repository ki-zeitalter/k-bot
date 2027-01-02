import {
  Box3,
  CanvasTexture,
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

interface GlowingMaterialHandle {
  readonly material: MeshStandardMaterial;
  readonly originalEmissive: Color;
  readonly originalEmissiveMap: Texture | null;
  readonly originalEmissiveIntensity: number;
  readonly maskTexture: Texture | null;
}

export interface PartLightRig {
  readonly glowingMaterials: readonly GlowingMaterialHandle[];
  /** Local-space offset inside the Part where its surrounding PointLight originates. */
  readonly lightOffset: Vector3;
  readonly hasModel: boolean;
  /** True once this Part has had a PartLight, so switching it to `null` darkens its glow. */
  controlled: boolean;
}

interface SurroundingLightCandidate {
  readonly worldPosition: Vector3;
  readonly color: string;
  readonly strength: number;
  readonly range: number;
}

export interface PartLightEntry {
  readonly group: Group;
  readonly rig: PartLightRig;
  readonly light: PartLight | null;
  readonly visible: boolean;
}

export interface PartLightSystem {
  /** Prepares glowing material clones and light origin for a newly mounted Part. */
  preparePart(visual: Object3D | null, isPlaceholder: boolean): PartLightRig;
  /** Updates a Part's glowing materials for the current Simulation Step. */
  applyGlow(
    rig: PartLightRig,
    light: PartLight | null,
    effectiveStep: number,
  ): void;
  /** Assigns pooled PointLights to the most important active Part lights in view. */
  updateSurroundingLights(
    entries: readonly PartLightEntry[],
    effectiveStep: number,
    camera: Camera,
    focusPoint: Vector3,
  ): void;
  /** Disposes pooled lights and per-Mission luminance mask textures. */
  dispose(): void;
}

/**
 * Converts a colored emissive map (e.g. cyan/amber pixels on black) into a white-on-black mask
 * so that `material.emissive` can tint those glowing areas to any color without multiplying to black.
 */
function buildLuminanceMask(texture: Texture): CanvasTexture | null {
  const source: unknown = texture.image;
  if (
    !source ||
    typeof source !== "object" ||
    !("width" in source) ||
    !("height" in source) ||
    typeof source.width !== "number" ||
    typeof source.height !== "number" ||
    source.width <= 0 ||
    source.height <= 0
  ) {
    return null;
  }

  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  try {
    // Three.js glTF textures store ImageBitmap, HTMLImageElement or HTMLCanvasElement in `image`.
    if (
      source instanceof ImageBitmap ||
      source instanceof HTMLImageElement ||
      source instanceof HTMLCanvasElement
    ) {
      ctx.drawImage(source, 0, 0);
    } else {
      return null;
    }
  } catch {
    return null;
  }

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = imageData;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    const maxChannel = Math.max(r, g, b);
    data[i] = maxChannel;
    data[i + 1] = maxChannel;
    data[i + 2] = maxChannel;
  }
  ctx.putImageData(imageData, 0, 0);

  const mask = new CanvasTexture(canvas);
  mask.flipY = texture.flipY;
  mask.wrapS = texture.wrapS;
  mask.wrapT = texture.wrapT;
  mask.repeat.copy(texture.repeat);
  mask.offset.copy(texture.offset);
  mask.rotation = texture.rotation;
  mask.center.copy(texture.center);
  mask.colorSpace = texture.colorSpace;
  mask.needsUpdate = true;
  return mask;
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

function computeLightWorldPosition(
  partGroup: Group,
  rig: PartLightRig,
): Vector3 {
  const worldPosition = rig.lightOffset
    .clone()
    .applyMatrix4(partGroup.matrixWorld);
  if (!rig.hasModel && worldPosition.y < MIN_FLOOR_LIGHT_HEIGHT) {
    worldPosition.y = MIN_FLOOR_LIGHT_HEIGHT;
  }
  return worldPosition;
}

export function disposePartLightRig(rig: PartLightRig): void {
  for (const handle of rig.glowingMaterials) {
    handle.material.dispose();
  }
}

/** Owns per-Mission glowing mask textures and the pooled PointLights attached to the Mission root. */
export function createPartLightSystem(root: Group): PartLightSystem {
  const lights: PointLight[] = [];
  for (let i = 0; i < MAX_SURROUNDING_LIGHTS; i++) {
    const light = new PointLight(0xffffff, 0, 0.01, 2);
    light.castShadow = false;
    root.add(light);
    lights.push(light);
  }

  const maskCache = new Map<Texture, Texture>();
  const createdMasks: CanvasTexture[] = [];
  const frustum = new Frustum();
  const projectionView = new Matrix4();
  const sphere = new Sphere();

  function getLuminanceMask(texture: Texture): Texture {
    const cached = maskCache.get(texture);
    if (cached) return cached;
    const built = buildLuminanceMask(texture);
    if (!built) {
      maskCache.set(texture, texture);
      return texture;
    }
    maskCache.set(texture, built);
    createdMasks.push(built);
    return built;
  }

  return {
    preparePart(visual, isPlaceholder) {
      if (!visual) {
        return {
          glowingMaterials: [],
          lightOffset: new Vector3(0, 0, 0),
          hasModel: false,
          controlled: false,
        };
      }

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
        visual.traverse((node) => {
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

      visual.updateMatrixWorld(true);
      const box = new Box3().setFromObject(visual);
      const lightOffset = box.isEmpty()
        ? new Vector3(0, 0, 0)
        : box.getCenter(new Vector3());

      return {
        glowingMaterials,
        lightOffset,
        hasModel: true,
        controlled: false,
      };
    },

    applyGlow(rig, light, effectiveStep) {
      if (light !== null) rig.controlled = true;
      if (rig.glowingMaterials.length === 0) return;

      if (light === null) {
        for (const handle of rig.glowingMaterials) {
          if (rig.controlled) {
            handle.material.emissiveIntensity = 0;
          } else {
            handle.material.emissive.copy(handle.originalEmissive);
            handle.material.emissiveMap = handle.originalEmissiveMap;
            handle.material.emissiveIntensity =
              handle.originalEmissiveIntensity;
          }
        }
        return;
      }

      const strength = effectiveLightStrength(light, isFlashOn(effectiveStep));
      for (const handle of rig.glowingMaterials) {
        handle.material.emissive.set(light.color);
        handle.material.emissiveMap = handle.maskTexture;
        handle.material.emissiveIntensity = strength * EMISSIVE_INTENSITY_SCALE;
      }
    },

    updateSurroundingLights(entries, effectiveStep, camera, focusPoint) {
      const flashOn = isFlashOn(effectiveStep);
      camera.updateMatrixWorld();
      projectionView.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      );
      frustum.setFromProjectionMatrix(projectionView);

      const visible: { candidate: SurroundingLightCandidate; score: number }[] =
        [];
      for (const entry of entries) {
        if (!entry.visible || !entry.light) continue;
        const strength = effectiveLightStrength(entry.light, flashOn);
        if (strength <= 0 || entry.light.range <= 0) continue;
        const worldPosition = computeLightWorldPosition(entry.group, entry.rig);
        sphere.set(worldPosition, entry.light.range);
        if (!frustum.intersectsSphere(sphere)) continue;
        const distSq = worldPosition.distanceToSquared(focusPoint);
        const score =
          (strength * Math.max(1, entry.light.range)) / (1 + distSq * 0.05);
        visible.push({
          candidate: {
            worldPosition,
            color: entry.light.color,
            strength,
            range: entry.light.range,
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
