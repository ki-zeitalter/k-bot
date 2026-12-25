import { expect, test } from "vitest";
import { createSimulation, createStepClock } from "../src/simulation/index.ts";

const RIGHT = { x: 1, z: 0 };

function advance(
  simulation: ReturnType<typeof createSimulation>,
  steps: number,
  input = RIGHT,
) {
  for (let i = 0; i < steps; i++) simulation.step(input);
}

test("the object moves in the input direction, 4 units in 60 Simulation Steps", () => {
  const simulation = createSimulation();
  advance(simulation, 60);
  expect(simulation.state.object.x).toBeCloseTo(4);
  expect(simulation.state.object.z).toBe(0);
});

test("moving diagonally is not faster than moving straight", () => {
  const simulation = createSimulation();
  advance(simulation, 60, { x: 1, z: -1 });
  expect(simulation.state.object.x).toBeCloseTo(2.828, 3);
  expect(simulation.state.object.z).toBeCloseTo(-2.828, 3);
});

test("the object stops at the edge of the ground, 10 units from the center", () => {
  const simulation = createSimulation();
  advance(simulation, 600, { x: 1, z: 0 });
  expect(simulation.state.object).toEqual({ x: 10, z: 0 });
  advance(simulation, 600, { x: 0, z: -1 });
  expect(simulation.state.object).toEqual({ x: 10, z: -10 });
});

test.each([30, 60, 144])(
  "one second at %i frames per second is 60 Simulation Steps",
  (fps) => {
    const clock = createStepClock();
    let steps = 0;
    for (let frame = 0; frame < fps; frame++) steps += clock.stepsDue(1 / fps);
    // Rounding may leave the last Simulation Step to the next frame.
    expect(steps + clock.stepsDue(0.001)).toBe(60);
  },
);

test("after a long pause, only a quarter of a second is caught up", () => {
  const clock = createStepClock();
  expect(clock.stepsDue(3600)).toBe(15);
  expect(clock.stepsDue(0.001)).toBe(0);
});
