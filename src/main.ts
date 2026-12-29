import { createKeyboardInput } from "./input/index.ts";
import { createRendering } from "./rendering/index.ts";
import { createPrototypeRendering } from "./rendering/prototype-style/index.ts";
import { createSimulation, createStepClock } from "./simulation/index.ts";

const canvas = document.querySelector("canvas");
if (!canvas) throw new Error("index.html has no canvas");

const simulation = createSimulation();
const clock = createStepClock();
const input = createKeyboardInput(window);
// PROTOTYPE (issue #85): the production build keeps the real Rendering.
const rendering =
  import.meta.env.MODE === "production"
    ? { ...createRendering(canvas), turnInput: undefined }
    : createPrototypeRendering(canvas);

let previous: number | undefined;
let paused = false;

function advance(steps: number) {
  for (let i = 0; i < steps; i++) {
    const keys = input.read();
    simulation.step(rendering.turnInput?.(keys) ?? keys);
  }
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
    get state() {
      return simulation.state;
    },
    pause() {
      paused = true;
    },
    advance,
  };
}

requestAnimationFrame(frame);
