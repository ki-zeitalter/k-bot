import {
  Group,
  SkinnedMesh,
  Vector3,
  type Object3D,
  type Texture,
} from "three";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import {
  DEFAULT_FLOOR_TYPE_ID,
  DEFAULT_MISSION_LIGHT,
  lerpPosition,
  type Direction,
  type MissionFloor,
  type MissionLight,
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
import { disposeObjectGraph } from "./dispose.ts";
import { createMissionFloor, type BuiltMissionFloor } from "./floor.ts";
import { createGameCamera, VIEW_HEIGHT } from "./game-camera.ts";
import type { Interpolation } from "./interpolation.ts";
import { buildLuminanceMask } from "./luminance-mask.ts";
import { createNightView } from "./night-view.ts";
import {
  createObjectClipPlayer,
  type ObjectClipPlayer,
} from "./object-animation.ts";
import {
  createPartLightSystem,
  type PartLightHandle,
  type PartLightSystem,
} from "./part-lights.ts";
import { toScreen } from "./screen-position.ts";

export {
  loadMissionModels,
  loadMissionTextures,
  loadModel,
  type LoadedMissionModels,
  type LoadedMissionTextures,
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
  readonly effectiveStep: number;
}

interface PartNode {
  readonly group: Group;
  readonly lightHandle: PartLightHandle;
  readonly clipPlayer?: ObjectClipPlayer;
  readonly placeholder?: Object3D;
  readonly clonedVisual?: Object3D;
}

interface ObjectNodes {
  readonly group: Group;
  readonly parts: ReadonlyMap<string, PartNode>;
}

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface ViewportAdapter {
  /** Current logical viewport size in CSS pixels, or undefined while hidden or unlaid-out. */
  measure(): ViewportSize | undefined;
  /** Subscribes to viewport size changes and returns a cleanup callback. */
  observe(onResize: () => void): () => void;
}

export interface RenderingOptions {
  /** Element whose client box defines the viewport (e.g. an editor pane). */
  readonly container?: HTMLElement;
  /** Custom viewport sizing adapter; overrides `container` and default window sizing. */
  readonly viewport?: ViewportAdapter;
}

export interface RenderingMountOptions {
  readonly floor?: MissionFloor;
  readonly light?: MissionLight;
  readonly textures?: ReadonlyMap<string, Texture>;
}

export interface Rendering {
  /** Builds the 3D scene for a Mission's floor, light, objects and Parts, replacing any previous Mission. */
  mount(
    state: SimulationState,
    models: ReadonlyMap<string, LoadedModel>,
    options?: RenderingMountOptions,
  ): void;
  /** Removes the current Mission's objects from the scene. */
  unmount(): void;
  /** Sets the logical viewport size in CSS pixels for both drawing and `toScreen`. */
  resize(width: number, height: number): void;
  draw(
    state: SimulationState,
    interpolation?: Interpolation,
    events?: readonly SimulationEvent[],
  ): void;
  /** Name of the animation clip currently playing on the android, or null. */
  readonly clip: ClipName | null;
  /** Where the camera shows a position, in CSS pixels from the top left of the viewport. */
  toScreen(position: Position): { x: number; y: number };
  /** Unmounts the active Mission, detaches viewport observers, and releases Three.js and WebGL allocations. */
  dispose(): void;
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
  lightSystem: PartLightSystem,
): { node: PartNode; animation?: CharacterAnimation } {
  const partGroup = new Group();
  partGroup.position.set(part.position.x, part.position.y, part.position.z);
  partGroup.rotation.y = part.rotation * DEG_TO_RAD;

  if (part.model === null) {
    return {
      node: {
        group: partGroup,
        lightHandle: lightSystem.addPart(partGroup),
      },
    };
  }

  const loaded = models.get(part.model);
  const visual = loaded ? cloneSkeleton(loaded.object) : createPlaceholderBox();
  partGroup.add(visual);

  const lightHandle = lightSystem.addPart(partGroup, {
    object: visual,
    isPlaceholder: !loaded,
  });
  const animation =
    isAndroid && loaded
      ? createCharacterAnimation({ object: visual, clips: loaded.clips })
      : undefined;
  const clipPlayer =
    !isAndroid && loaded && loaded.clips.length > 0
      ? createObjectClipPlayer(visual, loaded.clips)
      : undefined;

  const node: PartNode = {
    group: partGroup,
    lightHandle,
    ...(clipPlayer ? { clipPlayer } : {}),
    ...(loaded ? { clonedVisual: visual } : { placeholder: visual }),
  };
  return animation ? { node, animation } : { node };
}

function buildObjectNode(
  obj: ObjectState,
  androidId: string,
  models: ReadonlyMap<string, LoadedModel>,
  lightSystem: PartLightSystem,
): { node: ObjectNodes; animation?: CharacterAnimation } {
  const objectGroup = new Group();
  const partNodes = new Map<string, PartNode>();
  const isAndroid = obj.id === androidId;
  let animation: CharacterAnimation | undefined;

  for (const part of Object.values(obj.parts)) {
    const built = buildPartGroup(part, models, isAndroid, lightSystem);
    objectGroup.add(built.node.group);
    partNodes.set(part.name, built.node);
    if (!animation && built.animation) animation = built.animation;
  }

  return animation
    ? { node: { group: objectGroup, parts: partNodes }, animation }
    : { node: { group: objectGroup, parts: partNodes } };
}

function disposeObjectNode(
  node: ObjectNodes,
  lightSystem: PartLightSystem | undefined,
): void {
  for (const part of node.parts.values()) {
    lightSystem?.removePart(part.lightHandle);
    part.clipPlayer?.dispose();
    if (part.placeholder) {
      disposeObjectGraph(part.placeholder);
    }
    part.clonedVisual?.traverse((child) => {
      if (child instanceof SkinnedMesh) child.skeleton?.dispose();
    });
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
  lightSystem: PartLightSystem | undefined,
): void {
  const { alpha, effectiveStep } = moment;
  const position = prevObj
    ? lerpPosition(prevObj.position, obj.position, alpha)
    : obj.position;
  node.group.visible = obj.visible;
  node.group.position.set(position.x, position.y, position.z);
  node.group.rotation.y = objectRotationRadians(obj, prevObj, moment);

  for (const part of Object.values(obj.parts)) {
    const partNode = node.parts.get(part.name);
    if (!partNode) continue;
    updatePartGroup(partNode.group, part, prevObj?.parts[part.name], alpha);
    lightSystem?.setPartLight(partNode.lightHandle, part.light, obj.visible);
    partNode.clipPlayer?.apply(effectiveStep);
  }
}

function positiveSize(width: number, height: number): ViewportSize | undefined {
  return width > 0 && height > 0 ? { width, height } : undefined;
}

function measureContentBox(element: HTMLElement): ViewportSize | undefined {
  const style = window.getComputedStyle(element);
  const horizontalPadding =
    (Number.parseFloat(style.paddingLeft) || 0) +
    (Number.parseFloat(style.paddingRight) || 0);
  const verticalPadding =
    (Number.parseFloat(style.paddingTop) || 0) +
    (Number.parseFloat(style.paddingBottom) || 0);
  return positiveSize(
    element.clientWidth - horizontalPadding,
    element.clientHeight - verticalPadding,
  );
}

function createWindowViewportAdapter(): ViewportAdapter {
  return {
    measure: () => positiveSize(window.innerWidth, window.innerHeight),
    observe(onResize) {
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    },
  };
}

function createContainerViewportAdapter(
  container: HTMLElement,
): ViewportAdapter {
  return {
    measure: () => measureContentBox(container),
    observe(onResize) {
      const observer =
        typeof ResizeObserver !== "undefined"
          ? new ResizeObserver(onResize)
          : undefined;
      observer?.observe(container);
      window.addEventListener("resize", onResize);
      return () => {
        observer?.disconnect();
        window.removeEventListener("resize", onResize);
      };
    },
  };
}

const DEFAULT_FLOOR: MissionFloor = {
  type: DEFAULT_FLOOR_TYPE_ID,
  tiles: [],
};
const EMPTY_TEXTURES: ReadonlyMap<string, Texture> = new Map();

export function createRendering(
  canvas: HTMLCanvasElement,
  options: RenderingOptions = {},
): Rendering {
  const night = createNightView(canvas, { lamps: false, defaultFloor: false });
  const gameCamera = createGameCamera();
  const hasCustomViewport = options.viewport !== undefined;
  const updateCanvasStyle = options.container !== canvas;
  const viewport =
    options.viewport ??
    (options.container
      ? createContainerViewportAdapter(options.container)
      : createWindowViewportAdapter());

  let missionRoot: Group | undefined;
  let missionFloor: BuiltMissionFloor | undefined;
  let lightSystem: PartLightSystem | undefined;
  let animation: CharacterAnimation | undefined;
  const objectNodes = new Map<string, ObjectNodes>();
  const focusVector = new Vector3();
  let viewportWidth = 1;
  let viewportHeight = 1;
  let lastSizeKey = "";
  let disposed = false;

  function applyViewportSize(
    width: number,
    height: number,
    updateStyle: boolean,
  ) {
    if (disposed || width <= 0 || height <= 0) return;
    const sizeKey = `${width}x${height}@${window.devicePixelRatio}:${updateStyle}`;
    if (sizeKey === lastSizeKey) return;
    lastSizeKey = sizeKey;
    viewportWidth = width;
    viewportHeight = height;
    night.setSize(width, height, updateStyle);
    gameCamera.fit(width / height, VIEW_HEIGHT);
  }

  function resize(width: number, height: number) {
    applyViewportSize(width, height, updateCanvasStyle);
  }

  function syncViewport(allowWindowFallback: boolean) {
    const measured = viewport.measure();
    if (measured) {
      applyViewportSize(measured.width, measured.height, updateCanvasStyle);
      return;
    }
    if (allowWindowFallback && !hasCustomViewport) {
      const fallback = positiveSize(window.innerWidth, window.innerHeight);
      if (fallback) {
        // Avoid stamping full-window inline CSS onto a canvas inside an initially hidden container.
        applyViewportSize(
          fallback.width,
          fallback.height,
          options.container === undefined,
        );
      }
    }
  }

  syncViewport(true);
  const stopObservingViewport = viewport.observe(() => syncViewport(false));
  gameCamera.follow({ x: 0, y: 0, z: 0 });

  function unmount() {
    animation?.dispose();
    animation = undefined;
    for (const node of objectNodes.values()) {
      disposeObjectNode(node, lightSystem);
    }
    objectNodes.clear();
    lightSystem?.dispose();
    lightSystem = undefined;
    missionFloor?.dispose();
    missionFloor = undefined;
    missionRoot?.removeFromParent();
    missionRoot = undefined;
    night.setLight(DEFAULT_MISSION_LIGHT);
  }

  function mount(
    state: SimulationState,
    models: ReadonlyMap<string, LoadedModel>,
    mountOptions?: RenderingMountOptions,
  ) {
    if (disposed) return;
    unmount();
    night.setGround(state.bounds);
    night.setLight(mountOptions?.light ?? DEFAULT_MISSION_LIGHT);

    const root = new Group();
    const builtFloor = createMissionFloor(
      state.bounds,
      mountOptions?.floor ?? DEFAULT_FLOOR,
      mountOptions?.textures ?? EMPTY_TEXTURES,
    );
    root.add(builtFloor.group);

    const system = createPartLightSystem(root, {
      createLuminanceMask: buildLuminanceMask,
    });
    for (const obj of state.objects) {
      const built = buildObjectNode(obj, state.android.id, models, system);
      root.add(built.node.group);
      objectNodes.set(obj.id, built.node);
      if (built.animation) animation = built.animation;
    }

    missionFloor = builtFloor;
    lightSystem = system;
    missionRoot = root;
    night.scene.add(root);
  }

  return {
    mount,
    unmount,
    resize,
    get clip() {
      return animation?.clip ?? null;
    },
    draw(state, interpolation, events) {
      if (disposed) return;
      const alpha = interpolation
        ? Math.min(1, Math.max(0, interpolation.alpha))
        : 1;
      const previous = alpha < 1 ? interpolation?.previous : undefined;
      const effectiveStep = previous
        ? previous.step + (state.step - previous.step) * alpha
        : state.step;
      const moment: Moment = { state, previous, alpha, effectiveStep };
      const previousObjects = previous ? indexObjects(previous) : undefined;

      if (objectNodes.size !== state.objects.length) {
        const activeIds = new Set(state.objects.map((obj) => obj.id));
        for (const [id, node] of objectNodes) {
          if (!activeIds.has(id)) {
            disposeObjectNode(node, lightSystem);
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
            part.clipPlayer?.play(event.clip, event.step);
          }
        }
      }

      for (const obj of state.objects) {
        const node = objectNodes.get(obj.id);
        if (!node) continue;
        updateObjectNode(
          node,
          obj,
          previousObjects?.get(obj.id),
          moment,
          lightSystem,
        );
      }

      animation?.apply(state, previous ? { previous, alpha } : undefined);
      const cameraTarget = previous
        ? lerpPosition(previous.android.position, state.android.position, alpha)
        : state.android.position;
      gameCamera.follow(cameraTarget);

      if (missionRoot && lightSystem) {
        missionRoot.updateMatrixWorld(true);
        focusVector.set(cameraTarget.x, cameraTarget.y, cameraTarget.z);
        lightSystem.update(effectiveStep, gameCamera.camera, focusVector);
      }

      night.draw(gameCamera.camera);
    },
    toScreen(position) {
      return toScreen(
        position,
        gameCamera.camera,
        viewportWidth,
        viewportHeight,
      );
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unmount();
      stopObservingViewport();
      night.dispose();
    },
  };
}
