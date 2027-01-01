import {
  ACESFilmicToneMapping,
  HalfFloatType,
  PCFShadowMap,
  PerspectiveCamera,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
  type Camera,
  type Scene,
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { Bounds } from "../simulation/index.ts";
import { createNightScene, type NightSceneOptions } from "./night-scene.ts";

/** Default ground size for the asset viewer. */
const DEFAULT_GROUND_SIZE = 21;

/** The ground at night with its lights and glow. The game and the asset viewer both draw with it. */
export interface NightView {
  /** Holds the ground and the lights; add what else is to be seen. */
  readonly scene: Scene;
  /** Fits the ground floor to a Mission's bounds. */
  setGround(bounds: Bounds): void;
  /** In CSS pixels. */
  setSize(width: number, height: number): void;
  draw(camera: Camera): void;
}

export function createNightView(
  canvas: HTMLCanvasElement,
  options?: NightSceneOptions,
): NightView {
  const renderer = new WebGLRenderer({ canvas });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;

  const nightScene = createNightScene(renderer, DEFAULT_GROUND_SIZE, options);
  const { scene } = nightScene;

  // The scene is drawn into this target instead of the canvas, so smoothing edges is set here.
  const target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    samples: 4,
  });
  const composer = new EffectComposer(renderer, target);
  // `draw` replaces the camera.
  const scenePass = new RenderPass(scene, new PerspectiveCamera());
  composer.addPass(scenePass);
  // Only what is brighter than white glows.
  composer.addPass(new UnrealBloomPass(new Vector2(1, 1), 0.35, 0.5, 1));
  composer.addPass(new OutputPass());

  return {
    scene,
    setGround(bounds) {
      nightScene.setGround(bounds);
    },
    setSize(width, height) {
      renderer.setPixelRatio(window.devicePixelRatio);
      renderer.setSize(width, height);
      composer.setPixelRatio(window.devicePixelRatio);
      composer.setSize(width, height);
    },
    draw(camera) {
      scenePass.camera = camera;
      composer.render();
    },
  };
}
