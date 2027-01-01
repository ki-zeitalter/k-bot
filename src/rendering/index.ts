import { Group } from "three";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import type { Position, SimulationState } from "../simulation/index.ts";
import { createPlaceholderBox, type LoadedModel } from "./assets.ts";
import {
  createCharacterAnimation,
  type CharacterAnimation,
  type ClipName,
} from "./character-animation.ts";
import { createGameCamera, VIEW_HEIGHT } from "./game-camera.ts";
import { createNightView } from "./night-view.ts";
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

interface ObjectNodes {
  readonly group: Group;
  readonly parts: ReadonlyMap<string, Group>;
}

export interface Rendering {
  /** Builds the 3D scene for a Mission's objects and Parts, replacing any previous Mission. */
  mount(state: SimulationState, models: ReadonlyMap<string, LoadedModel>): void;
  /** Removes the current Mission's objects from the scene. */
  unmount(): void;
  draw(state: SimulationState): void;
  /** Name of the animation clip currently playing on the android, or null. */
  readonly clip: ClipName | null;
  /** Where the camera shows a position, in CSS pixels from the top left of the window. */
  toScreen(position: Position): { x: number; y: number };
}

export function createRendering(canvas: HTMLCanvasElement): Rendering {
  const night = createNightView(canvas, { lamps: false });
  const gameCamera = createGameCamera();

  let missionRoot: Group | undefined;
  let animation: CharacterAnimation | undefined;
  const objectNodes = new Map<string, ObjectNodes>();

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
    missionRoot?.removeFromParent();
    missionRoot = undefined;
    objectNodes.clear();
  }

  function mount(
    state: SimulationState,
    models: ReadonlyMap<string, LoadedModel>,
  ) {
    unmount();
    night.setGround(state.bounds);

    const root = new Group();
    for (const obj of state.objects) {
      const objectGroup = new Group();
      const partGroups = new Map<string, Group>();

      for (const part of Object.values(obj.parts)) {
        const partGroup = new Group();
        partGroup.position.set(
          part.position.x,
          part.position.y,
          part.position.z,
        );
        partGroup.rotation.y = part.rotation * DEG_TO_RAD;

        if (part.model !== null) {
          const loaded = models.get(part.model);
          const visual = loaded
            ? cloneSkeleton(loaded.object)
            : createPlaceholderBox();
          partGroup.add(visual);
          if (obj.id === state.android.id && loaded && !animation) {
            animation = createCharacterAnimation({
              object: visual,
              clips: loaded.clips,
            });
          }
        }

        objectGroup.add(partGroup);
        partGroups.set(part.name, partGroup);
      }

      root.add(objectGroup);
      objectNodes.set(obj.id, { group: objectGroup, parts: partGroups });
    }

    missionRoot = root;
    night.scene.add(root);
  }

  return {
    mount,
    unmount,
    get clip() {
      return animation?.clip ?? null;
    },
    draw(state) {
      for (const obj of state.objects) {
        const node = objectNodes.get(obj.id);
        if (!node) continue;
        node.group.visible = obj.visible;
        node.group.position.set(obj.position.x, obj.position.y, obj.position.z);
        node.group.rotation.y =
          obj.id === state.android.id
            ? Math.atan2(state.android.facing.x, state.android.facing.z)
            : obj.rotation * DEG_TO_RAD;

        for (const part of Object.values(obj.parts)) {
          const partGroup = node.parts.get(part.name);
          if (!partGroup) continue;
          partGroup.position.set(
            part.position.x,
            part.position.y,
            part.position.z,
          );
          partGroup.rotation.y = part.rotation * DEG_TO_RAD;
        }
      }

      animation?.apply(state);
      gameCamera.follow(state.android.position);
      night.draw(gameCamera.camera);
    },
    toScreen(position) {
      const { innerWidth, innerHeight } = window;
      return toScreen(position, gameCamera.camera, innerWidth, innerHeight);
    },
  };
}
