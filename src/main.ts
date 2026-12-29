import { mountCredits } from "./credits/index.ts";
import { createKeyboardInput } from "./input/index.ts";
import { createRendering } from "./rendering/index.ts";
import { createSimulation, createStepClock } from "./simulation/index.ts";

const canvas = document.querySelector("canvas");
if (!canvas) throw new Error("index.html has no canvas");

const simulation = createSimulation();
const clock = createStepClock();
const input = createKeyboardInput(window);
const rendering = createRendering(canvas);
mountCredits(document.body, (open) => input.setEnabled(!open));

let previous: number | undefined;
let paused = false;

function advance(steps: number) {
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
    get state() {
      return simulation.state;
    },
    pause() {
      paused = true;
    },
    advance,
    toScreen: (position) => rendering.toScreen(position),
  };
}

requestAnimationFrame(frame);
