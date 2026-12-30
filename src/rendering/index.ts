import { Vector3 } from "three";
import type { Position, SimulationState } from "../simulation/index.ts";
import type { LoadedAssets } from "./assets.ts";
import {
  createCharacterAnimation,
  type ClipName,
} from "./character-animation.ts";
import { createGameCamera, VIEW_HEIGHT } from "./game-camera.ts";
import { createNightView } from "./night-view.ts";

export {
  loadAssets,
  loadModel,
  type LoadedAssets,
  type LoadedModel,
} from "./assets.ts";
export { createGameCamera, VIEW_HEIGHT } from "./game-camera.ts";
export { createNightView } from "./night-view.ts";

export interface Rendering {
  draw(state: SimulationState): void;
  /** Name of the animation clip currently playing, or null when the model holds a still pose. */
  readonly clip: ClipName | null;
  /** Where the camera shows a position, in CSS pixels from the top left of the window. */
  toScreen(position: Position): { x: number; y: number };
}

export function createRendering(
  canvas: HTMLCanvasElement,
  assets: LoadedAssets,
): Rendering {
  const view = createNightView(canvas);
  const character = assets.android.object;
  const animation = createCharacterAnimation(assets.android);
  view.scene.add(character);

  const game = createGameCamera();

  function fitToWindow() {
    const { innerWidth: width, innerHeight: height } = window;
    view.setSize(width, height);
    game.fit(width / height, VIEW_HEIGHT);
  }
  fitToWindow();
  window.addEventListener("resize", fitToWindow);
  game.follow({ x: 0, y: 0, z: 0 });

  return {
    get clip() {
      return animation.clip;
    },
    draw(state) {
      const { x, y, z } = state.object;
      character.position.set(x, y, z);
      character.rotation.y = Math.atan2(state.facing.x, state.facing.z);
      animation.apply(state);
      game.follow(state.object);
      view.draw(game.camera);
    },
    toScreen({ x, y, z }) {
      const projected = new Vector3(x, y, z).project(game.camera);
      return {
        x: ((1 + projected.x) / 2) * window.innerWidth,
        y: ((1 - projected.y) / 2) * window.innerHeight,
      };
    },
  };
}
