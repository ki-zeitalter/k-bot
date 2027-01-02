import { Group, Vector3 } from "three";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import {
  lerpPosition,
  type Direction,
  type ObjectState,
  type PartState,
  type Position,
  type SimulationEvent,
  type SimulationState,
} from "../simulation/index.ts";
import { createPlaceholderBox, type LoadedModel } from "./assets.ts";
import {
  createCharacterAnimation,
  type CharacterAnimation,
  type ClipName,
} from "./character-animation.ts";
import { createGameCamera, VIEW_HEIGHT } from "./game-camera.ts";
import type { Interpolation } from "./interpolation.ts";
import { createNightView } from "./night-view.ts";
import {
  createObjectClipPlayer,
  type ObjectClipPlayer,
} from "./object-animation.ts";
import {
  applyPartGlow,
  computeLightWorldPosition,
  createSurroundingLightPool,
  disposePartLightRig,
  effectiveLightStrength,
  isFlashOn,
  preparePartLightRig,
  type PartLightRig,
  type SurroundingLightCandidate,
  type SurroundingLightPool,
} from "./part-lights.ts";
import { toScreen } from "./screen-position.ts";

export {
  createPlaceholderBox,
  loadMissionModels,
  loadModel,
  type LoadedMissionModels,
  type LoadedModel,
} from "./assets.ts";
export { createGameCamera, VIEW_HEIGHT } from "./game-camera.ts";
export { createNightView } from "./night-view.ts";
export { toScreen } from "./screen-position.ts";

const DEG_TO_RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;

/** The moment to draw: a state and, between two Simulation Steps, the one before it. */
interface Moment {
  readonly state: SimulationState;
  readonly previous: SimulationState | undefined;
  readonly alpha: number;
}

interface PartNode {
  readonly group: Group;
  readonly lightRig: PartLightRig;
  readonly clipPlayer?: ObjectClipPlayer;
}

interface ObjectNodes {
  readonly group: Group;
  readonly parts: ReadonlyMap<string, PartNode>;
}

export interface Rendering {
  /** Builds the 3D scene for a Mission's objects and Parts, replacing any previous Mission. */
  mount(state: SimulationState, models: ReadonlyMap<string, LoadedModel>): void;
  /** Removes the current Mission's objects from the scene. */
  unmount(): void;
  draw(
    state: SimulationState,
    interpolation?: Interpolation,
    events?: readonly SimulationEvent[],
  ): void;
  /** Name of the animation clip currently playing on the android, or null. */
  readonly clip: ClipName | null;
  /** Where the camera shows a position, in CSS pixels from the top left of the window. */
  toScreen(position: Position): { x: number; y: number };
}

function lerp(from: number, to: number, alpha: number): number {
  return from + (to - from) * alpha;
}

function lerpAngleRadians(from: number, to: number, alpha: number): number {
  const delta =
    ((((to - from + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
  return from + delta * alpha;
}

function facingAngle(facing: Direction): number {
  return Math.atan2(facing.x, facing.z);
}

function buildPartGroup(
  part: PartState,
  models: ReadonlyMap<string, LoadedModel>,
  isAndroid: boolean,
): { node: PartNode; animation?: CharacterAnimation } {
  const partGroup = new Group();
  partGroup.position.set(part.position.x, part.position.y, part.position.z);
  partGroup.rotation.y = part.rotation * DEG_TO_RAD;

  if (part.model === null) {
    return {
      node: {
        group: partGroup,
        lightRig: preparePartLightRig(null, false),
      },
    };
  }

  const loaded = models.get(part.model);
  const visual = loaded ? cloneSkeleton(loaded.object) : createPlaceholderBox();
  partGroup.add(visual);

  const lightRig = preparePartLightRig(visual, !loaded);
  const animation =
    isAndroid && loaded
      ? createCharacterAnimation({ object: visual, clips: loaded.clips })
      : undefined;
  const clipPlayer =
    !isAndroid && loaded && loaded.clips.length > 0
      ? createObjectClipPlayer(visual, loaded.clips)
      : undefined;

  const node: PartNode = clipPlayer
    ? { group: partGroup, lightRig, clipPlayer }
    : { group: partGroup, lightRig };
  return animation ? { node, animation } : { node };
}

function buildObjectNode(
  obj: ObjectState,
  androidId: string,
  models: ReadonlyMap<string, LoadedModel>,
): { node: ObjectNodes; animation?: CharacterAnimation } {
  const objectGroup = new Group();
  const partNodes = new Map<string, PartNode>();
  const isAndroid = obj.id === androidId;
  let animation: CharacterAnimation | undefined;

  for (const part of Object.values(obj.parts)) {
    const built = buildPartGroup(part, models, isAndroid);
    objectGroup.add(built.node.group);
    partNodes.set(part.name, built.node);
    if (!animation && built.animation) animation = built.animation;
  }

  return animation
    ? { node: { group: objectGroup, parts: partNodes }, animation }
    : { node: { group: objectGroup, parts: partNodes } };
}

function disposeObjectNode(node: ObjectNodes): void {
  for (const part of node.parts.values()) {
    disposePartLightRig(part.lightRig);
    part.clipPlayer?.dispose();
  }
  node.group.removeFromParent();
}

function indexObjects(
  state: SimulationState,
): ReadonlyMap<string, ObjectState> {
  const map = new Map<string, ObjectState>();
  for (const obj of state.objects) map.set(obj.id, obj);
  return map;
}

function updatePartGroup(
  partGroup: Group,
  part: PartState,
  prevPart: PartState | undefined,
  alpha: number,
): void {
  const position = prevPart
    ? lerpPosition(prevPart.position, part.position, alpha)
    : part.position;
  const rotation = prevPart
    ? lerp(prevPart.rotation, part.rotation, alpha)
    : part.rotation;
  partGroup.position.set(position.x, position.y, position.z);
  partGroup.rotation.y = rotation * DEG_TO_RAD;
}

function objectRotationRadians(
  obj: ObjectState,
  prevObj: ObjectState | undefined,
  { state, previous, alpha }: Moment,
): number {
  if (obj.id === state.android.id) {
    const currAngle = facingAngle(state.android.facing);
    const prevAngle = previous
      ? facingAngle(previous.android.facing)
      : currAngle;
    return lerpAngleRadians(prevAngle, currAngle, alpha);
  }
  const rotation = prevObj
    ? lerp(prevObj.rotation, obj.rotation, alpha)
    : obj.rotation;
  return rotation * DEG_TO_RAD;
}

function updateObjectNode(
  node: ObjectNodes,
  obj: ObjectState,
  prevObj: ObjectState | undefined,
  moment: Moment,
): void {
  const { alpha } = moment;
  const position = prevObj
    ? lerpPosition(prevObj.position, obj.position, alpha)
    : obj.position;
  node.group.visible = obj.visible;
  node.group.position.set(position.x, position.y, position.z);
  node.group.rotation.y = objectRotationRadians(obj, prevObj, moment);

  for (const part of Object.values(obj.parts)) {
    const partNode = node.parts.get(part.name);
    if (partNode) {
      updatePartGroup(partNode.group, part, prevObj?.parts[part.name], alpha);
    }
  }
}

export function createRendering(canvas: HTMLCanvasElement): Rendering {
  const night = createNightView(canvas, { lamps: false });
  const gameCamera = createGameCamera();

  let missionRoot: Group | undefined;
  let lightPool: SurroundingLightPool | undefined;
  let animation: CharacterAnimation | undefined;
  const objectNodes = new Map<string, ObjectNodes>();
  const focusVector = new Vector3();

  function fitToWindow() {
    const { innerWidth: width, innerHeight: height } = window;
    night.setSize(width, height);
    gameCamera.fit(width / height, VIEW_HEIGHT);
  }
  fitToWindow();
  window.addEventListener("resize", fitToWindow);
  gameCamera.follow({ x: 0, y: 0, z: 0 });

  function unmount() {
    animation?.dispose();
    animation = undefined;
    lightPool?.dispose();
    lightPool = undefined;
    for (const node of objectNodes.values()) {
      disposeObjectNode(node);
    }
    objectNodes.clear();
    missionRoot?.removeFromParent();
    missionRoot = undefined;
  }

  function mount(
    state: SimulationState,
    models: ReadonlyMap<string, LoadedModel>,
  ) {
    unmount();
    night.setGround(state.bounds);

    const root = new Group();
    for (const obj of state.objects) {
      const built = buildObjectNode(obj, state.android.id, models);
      root.add(built.node.group);
      objectNodes.set(obj.id, built.node);
      if (built.animation) animation = built.animation;
    }

    lightPool = createSurroundingLightPool(root);
    missionRoot = root;
    night.scene.add(root);
  }

  return {
    mount,
    unmount,
    get clip() {
      return animation?.clip ?? null;
    },
    draw(state, interpolation, events) {
      const alpha = interpolation
        ? Math.min(1, Math.max(0, interpolation.alpha))
        : 1;
      const previous = alpha < 1 ? interpolation?.previous : undefined;
      const moment: Moment = { state, previous, alpha };
      const previousObjects = previous ? indexObjects(previous) : undefined;
      const effectiveStep = previous
        ? previous.step + (state.step - previous.step) * alpha
        : state.step;
      const flashOn = isFlashOn(effectiveStep);

      if (objectNodes.size !== state.objects.length) {
        const activeIds = new Set(state.objects.map((obj) => obj.id));
        for (const [id, node] of objectNodes) {
          if (!activeIds.has(id)) {
            disposeObjectNode(node);
            objectNodes.delete(id);
          }
        }
      }

      if (events) {
        for (const event of events) {
          if (event.type !== "animation") continue;
          const node = objectNodes.get(event.object);
          if (!node) continue;
          for (const part of node.parts.values()) {
            part.clipPlayer?.trigger(event.clip, state.step);
          }
        }
      }

      for (const obj of state.objects) {
        const node = objectNodes.get(obj.id);
        if (!node) continue;
        updateObjectNode(node, obj, previousObjects?.get(obj.id), moment);
        for (const part of Object.values(obj.parts)) {
          const partNode = node.parts.get(part.name);
          if (!partNode) continue;
          applyPartGlow(partNode.lightRig, part.light, flashOn);
          partNode.clipPlayer?.apply(effectiveStep);
        }
      }

      animation?.apply(state, previous ? { previous, alpha } : undefined);
      const cameraTarget = previous
        ? lerpPosition(previous.android.position, state.android.position, alpha)
        : state.android.position;
      gameCamera.follow(cameraTarget);

      if (missionRoot && lightPool) {
        missionRoot.updateMatrixWorld(true);
        const candidates: SurroundingLightCandidate[] = [];
        for (const obj of state.objects) {
          if (!obj.visible) continue;
          const node = objectNodes.get(obj.id);
          if (!node) continue;
          for (const part of Object.values(obj.parts)) {
            if (!part.light) continue;
            const strength = effectiveLightStrength(part.light, flashOn);
            if (strength <= 0 || part.light.range <= 0) continue;
            const partNode = node.parts.get(part.name);
            if (!partNode) continue;
            candidates.push({
              worldPosition: computeLightWorldPosition(
                partNode.group,
                partNode.lightRig,
              ),
              color: part.light.color,
              strength,
              range: part.light.range,
            });
          }
        }
        focusVector.set(cameraTarget.x, cameraTarget.y, cameraTarget.z);
        lightPool.apply(candidates, gameCamera.camera, focusVector);
      }

      night.draw(gameCamera.camera);
    },
    toScreen(position) {
      const { innerWidth, innerHeight } = window;
      return toScreen(position, gameCamera.camera, innerWidth, innerHeight);
    },
  };
}
