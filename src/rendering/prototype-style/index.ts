// PROTOTYPE, throwaway. Which visual style and camera view do we aim for? (issue #85)
// Three styles (?variant=A|B|C) and three cameras (?camera=isometric|current|follow) on the game's own page.
import {
  ACESFilmicToneMapping,
  Fog,
  MathUtils,
  NoToneMapping,
  OrthographicCamera,
  PCFShadowMap,
  PerspectiveCamera,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { SimulationInput } from "../../simulation/index.ts";
import type { Rendering } from "../index.ts";
import { industrial } from "./industrial.ts";
import { ink } from "./ink.ts";
import { lowPoly } from "./low-poly.ts";
import type { Style } from "./shared.ts";

const VARIANTS = ["A", "B", "C"];
const VARIANT_NAMES = [
  "Low poly, daylight",
  "Industrial realism, night",
  "Ink comic, dusk",
];
const CAMERAS = ["isometric", "current", "follow"];
const CAMERA_NAMES = ["Isometric", "Current (fixed)", "Close follow"];

export function createPrototypeRendering(canvas: HTMLCanvasElement) {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const styles: (Style | undefined)[] = [];
  const build = [lowPoly, () => industrial(renderer), ink];

  const query = new URLSearchParams(location.search);
  let variant = Math.max(0, VARIANTS.indexOf(query.get("variant") ?? "A"));
  let view = Math.max(0, CAMERAS.indexOf(query.get("camera") ?? "isometric"));
  let zoom = Number(query.get("zoom")) || 1;

  const perspective = new PerspectiveCamera(50, 1, 0.1, 300);
  const orthographic = new OrthographicCamera(-1, 1, 1, -1, 0.1, 300);

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(undefined!, perspective);
  const bloom = new UnrealBloomPass(new Vector2(1, 1), 0.35, 0.5, 1);
  composer.addPass(renderPass);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  function fitToWindow() {
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setPixelRatio(window.devicePixelRatio);
    composer.setSize(window.innerWidth, window.innerHeight);
  }
  fitToWindow();
  window.addEventListener("resize", fitToWindow);

  const labels = createSwitcher((variants, cameras) => {
    variant = (variant + variants + 3) % 3;
    view = (view + cameras + 3) % 3;
    if (cameras) zoom = 1;
    showState();
  });
  window.addEventListener("wheel", (event) => {
    zoom = MathUtils.clamp(zoom * Math.exp(event.deltaY * 0.001), 0.3, 2.5);
    showState();
  });
  function showState() {
    labels.variant.textContent = `${VARIANTS[variant]} (${VARIANT_NAMES[variant]})`;
    labels.camera.textContent = `${CAMERA_NAMES[view]}, distance ${zoom.toFixed(2)}`;
    const url = new URL(location.href);
    url.searchParams.set("variant", VARIANTS[variant]!);
    url.searchParams.set("camera", CAMERAS[view]!);
    url.searchParams.set("zoom", zoom.toFixed(2));
    history.replaceState(null, "", url);
  }
  showState();

  const last = new Vector3();
  let facing = 0.6;
  let stride = 0;

  function aim(target: Vector3) {
    const aspect = window.innerWidth / window.innerHeight;
    if (view === 0) {
      const half = 6.5 * zoom;
      Object.assign(orthographic, {
        left: -half * aspect,
        right: half * aspect,
        top: half,
        bottom: -half,
      });
      // Equal parts along all three axes: the classic isometric angle.
      orthographic.position.copy(target).addScalar(30);
      orthographic.lookAt(target);
      orthographic.updateProjectionMatrix();
      return orthographic;
    }
    perspective.aspect = aspect;
    if (view === 1) {
      perspective.position.set(0, 14, 18).multiplyScalar(zoom);
      perspective.lookAt(0, 0, 0);
    } else {
      perspective.position.set(
        target.x,
        0.6 + 2.4 * zoom,
        target.z + 5.5 * zoom,
      );
      perspective.lookAt(target.x, 1.4, target.z - 1);
    }
    perspective.updateProjectionMatrix();
    return perspective;
  }

  const rendering: Rendering = {
    draw(state) {
      const style = (styles[variant] ??= build[variant]!());
      const { hero, scene } = style;
      const { x, y, z } = state.object;
      const [dx, dz] = [x - last.x, z - last.z];
      const moved = Math.hypot(dx, dz);
      if (moved > 1e-4) {
        const turn = Math.atan2(dx, dz) - facing;
        facing += Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.25;
        stride += moved * 2.6;
      } else stride = 0;
      last.set(x, y, z);

      hero.root.position.set(x, y, z);
      hero.root.rotation.y = facing;
      const swing = Math.sin(stride) * 0.6;
      hero.legs.forEach((leg, i) => (leg.rotation.x = i ? swing : -swing));
      hero.arms.forEach((arm, i) => (arm.rotation.x = i ? -swing : swing));

      const time = performance.now() / 1000;
      style.drones.forEach((drone, i) => {
        const angle = time * 0.5 + i * Math.PI;
        drone.position.set(
          x + Math.cos(angle) * 1.5,
          2.1 + Math.sin(time * 2 + i) * 0.1,
          z + Math.sin(angle) * 1.5,
        );
        drone.rotation.y = -angle;
      });

      const target = new Vector3(x, 0.8, z);
      const camera = aim(target);
      const distance = camera.position.distanceTo(
        view === 1 ? new Vector3() : target,
      );
      if (scene.fog instanceof Fog) {
        scene.fog.near = distance + style.fog[0];
        scene.fog.far = distance + style.fog[1];
      }
      renderer.toneMapping =
        variant === 1 ? ACESFilmicToneMapping : NoToneMapping;
      renderer.toneMappingExposure = style.exposure;
      if (style.bloom) {
        renderPass.scene = scene;
        renderPass.camera = camera;
        composer.render();
      } else renderer.render(scene, camera);
    },
  };

  return {
    ...rendering,
    /** Turns the input, so that "up" means up on the screen in the isometric view too. */
    turnInput(input: SimulationInput): SimulationInput {
      if (view !== 0) return input;
      return {
        ...input,
        x: (input.x + input.z) * Math.SQRT1_2,
        z: (input.z - input.x) * Math.SQRT1_2,
      };
    },
  };
}

/** The arrow keys already move the character, so the switcher uses other keys. */
function createSwitcher(change: (variants: number, cameras: number) => void) {
  const bar = document.createElement("div");
  bar.style.cssText =
    "position:fixed;bottom:16px;left:50%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;white-space:nowrap;" +
    "padding:8px 14px;border-radius:999px;background:#000;color:#fff;font:14px system-ui;box-shadow:0 2px 12px #0008";
  const add = (tag: string, text: string, click?: () => void) => {
    const element = document.createElement(tag);
    element.textContent = text;
    if (click)
      element.addEventListener("click", () => {
        click();
        // Otherwise Space would press the button again instead of only jumping.
        element.blur();
      });
    bar.append(element);
    return element;
  };
  add("button", "←", () => change(-1, 0));
  const variant = add("b", "");
  add("button", "→", () => change(1, 0));
  add("span", "|");
  add("button", "←", () => change(0, -1));
  const camera = add("b", "");
  add("button", "→", () => change(0, 1));
  add("small", "V style · C camera · wheel distance · WASD, Shift, Space");
  document.body.append(bar);
  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "KeyV") change(event.shiftKey ? -1 : 1, 0);
    if (event.code === "KeyC") change(0, event.shiftKey ? -1 : 1);
  });
  return { variant, camera };
}
