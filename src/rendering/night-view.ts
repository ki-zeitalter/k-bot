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
import type { Bounds, MissionLight } from "../simulation/index.ts";
import { createNightScene, type NightSceneOptions } from "./night-scene.ts";

/** Default ground size for the asset viewer. */
const DEFAULT_GROUND_SIZE = 21;

/** The ground at night with its lights and glow. The game and the asset viewer both draw with it. */
export interface NightView {
  /** Holds the ground and the lights; add what else is to be seen. */
  readonly scene: Scene;
  /** Fits the ground floor to a Mission's bounds. */
  setGround(bounds: Bounds): void;
  /** Applies a Mission's surroundings and main directional light. */
  setLight(light: MissionLight): void;
  /** In CSS pixels. Set `updateStyle` to false when CSS controls the canvas element size. */
  setSize(width: number, height: number, updateStyle?: boolean): void;
  draw(camera: Camera): void;
  /** Releases the composer, render targets, passes, scene allocations, and WebGL renderer. */
  dispose(): void;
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
  const bloomPass = new UnrealBloomPass(new Vector2(1, 1), 0.35, 0.5, 1);
  composer.addPass(bloomPass);
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  let disposed = false;

  return {
    scene,
    setGround(bounds) {
      if (disposed) return;
      nightScene.setGround(bounds);
    },
    setLight(light) {
      if (disposed) return;
      nightScene.setLight(light);
    },
    setSize(width, height, updateStyle = true) {
      if (disposed) return;
      renderer.setPixelRatio(window.devicePixelRatio);
      renderer.setSize(width, height, updateStyle);
      composer.setPixelRatio(window.devicePixelRatio);
      composer.setSize(width, height);
    },
    draw(camera) {
      if (disposed) return;
      scenePass.camera = camera;
      composer.render();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scenePass.dispose();
      bloomPass.dispose();
      outputPass.dispose();
      // EffectComposer.dispose() disposes target (renderTarget1), its clone (renderTarget2), and copyPass.
      composer.dispose();
      nightScene.dispose();
      renderer.dispose();
    },
  };
}
