import { createKeyboardInput } from "./input/index.ts";
import { createRendering } from "./rendering/index.ts";
import { createSimulation, createStepClock } from "./simulation/index.ts";

const canvas = document.querySelector("canvas");
if (!canvas) throw new Error("index.html has no canvas");

const simulation = createSimulation();
const clock = createStepClock();
const input = createKeyboardInput(window);
const rendering = createRendering(canvas);

let previous: number | undefined;

function frame(now: number) {
  const steps = clock.stepsDue((now - (previous ?? now)) / 1000);
  previous = now;
  for (let i = 0; i < steps; i++) simulation.step(input.read());
  rendering.draw(simulation.state);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
