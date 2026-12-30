import { mountCredits } from "./credits/index.ts";
import { createKeyboardInput } from "./input/index.ts";
import {
  createRendering,
  loadAssets,
  type Rendering,
} from "./rendering/index.ts";
import { createSimulation, createStepClock } from "./simulation/index.ts";

const canvas = document.querySelector("canvas");
if (!canvas) throw new Error("index.html has no canvas");
const loadingDisplay = document.querySelector(".loading-display");

const simulation = createSimulation();
const clock = createStepClock();
const input = createKeyboardInput(window);

let rendering: Rendering | undefined;
let ready = false;
let creditsOpen = false;
let previous: number | undefined;
let paused = false;

function syncInput() {
  input.setEnabled(ready && !creditsOpen);
}
syncInput();

function advance(steps: number) {
  if (!rendering) throw new Error("App is not ready yet");
  for (let i = 0; i < steps; i++) simulation.step(input.read());
  rendering.draw(simulation.state);
}

function frame(now: number) {
  const steps = clock.stepsDue((now - (previous ?? now)) / 1000);
  previous = now;
  advance(paused ? 0 : steps);
  requestAnimationFrame(frame);
}

// Vite evaluates this condition when it builds, so the normal build does not contain the hook.
// `import.meta.env.DEV` would not do: it is also true in a build with NODE_ENV set to "test".
if (import.meta.env.MODE !== "production") {
  paused = new URLSearchParams(location.search).has("paused");
  window.testHook = {
    get ready() {
      return ready;
    },
    get state() {
      return simulation.state;
    },
    get clip() {
      return rendering?.clip ?? null;
    },
    pause() {
      paused = true;
    },
    advance,
    toScreen(position) {
      if (!rendering) throw new Error("App is not ready yet");
      return rendering.toScreen(position);
    },
  };
}

async function start(targetCanvas: HTMLCanvasElement) {
  const assets = await loadAssets();
  rendering = createRendering(targetCanvas, assets);
  mountCredits(document.body, (open) => {
    creditsOpen = open;
    syncInput();
  });
  rendering.draw(simulation.state);
  loadingDisplay?.remove();
  ready = true;
  syncInput();
  requestAnimationFrame(frame);
}

void start(canvas);
