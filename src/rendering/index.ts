import {
  ACESFilmicToneMapping,
  HalfFloatType,
  OrthographicCamera,
  PCFShadowMap,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import {
  GROUND_EXTENT,
  type Position,
  type SimulationState,
} from "../simulation/index.ts";
import type { LoadedAssets } from "./assets.ts";
import {
  createCharacterAnimation,
  type ClipName,
} from "./character-animation.ts";
import { createNightScene } from "./night-scene.ts";

export { loadAssets, type LoadedAssets } from "./assets.ts";
export type { ClipName } from "./character-animation.ts";

// The character's center can reach the edge, so the ground is drawn a little larger.
const GROUND_SIZE = 2 * GROUND_EXTENT + 1;

/** How many meters fit between the top and the bottom of the screen. */
const VIEW_HEIGHT = 15;
/** The camera looks at this height above the object's place on the ground, so jumps show as jumps. */
const AIM_HEIGHT = 0.8;
/** Along each axis. An orthographic view looks the same from any distance; this one is outside the scene. */
const CAMERA_OFFSET = 30;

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
  const renderer = new WebGLRenderer({ canvas });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;

  const scene = createNightScene(renderer, GROUND_SIZE);
  const character = assets.android.object;
  const animation = createCharacterAnimation(assets.android);
  scene.add(character);

  const camera = new OrthographicCamera();
  camera.far = 100;

  // The scene is drawn into this target instead of the canvas, so smoothing edges is set here.
  const target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    samples: 4,
  });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  // Only what is brighter than white glows.
  composer.addPass(new UnrealBloomPass(new Vector2(1, 1), 0.35, 0.5, 1));
  composer.addPass(new OutputPass());

  function fitToWindow() {
    const { innerWidth: width, innerHeight: height } = window;
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(width, height);
    composer.setPixelRatio(window.devicePixelRatio);
    composer.setSize(width, height);

    camera.top = VIEW_HEIGHT / 2;
    camera.bottom = -camera.top;
    camera.right = camera.top * (width / height);
    camera.left = -camera.right;
    camera.updateProjectionMatrix();
  }
  fitToWindow();
  window.addEventListener("resize", fitToWindow);

  function follow({ x, z }: Position) {
    // The same offset along all three axes gives the classic isometric angle: 35.3° down, turned by 45°.
    camera.position.set(x, AIM_HEIGHT, z).addScalar(CAMERA_OFFSET);
    camera.lookAt(x, AIM_HEIGHT, z);
    camera.updateMatrixWorld();
  }
  follow({ x: 0, y: 0, z: 0 });

  return {
    get clip() {
      return animation.clip;
    },
    draw(state) {
      const { x, y, z } = state.object;
      character.position.set(x, y, z);
      character.rotation.y = Math.atan2(state.facing.x, state.facing.z);
      animation.update(state);
      follow(state.object);
      composer.render();
    },
    toScreen({ x, y, z }) {
      const projected = new Vector3(x, y, z).project(camera);
      return {
        x: ((1 + projected.x) / 2) * window.innerWidth,
        y: ((1 - projected.y) / 2) * window.innerHeight,
      };
    },
  };
}
