import { expect, test } from "vitest";
import { createSimulation, createStepClock } from "../src/simulation/index.ts";

const IDLE = { x: 0, z: 0, jump: false, reset: false, run: false };
const RIGHT = { x: 1, z: 0, jump: false, reset: false, run: false };
const RUN_RIGHT = { x: 1, z: 0, jump: false, reset: false, run: true };
const JUMP = { x: 0, z: 0, jump: true, reset: false, run: false };
const RESET = { x: 0, z: 0, jump: false, reset: true, run: false };

function advance(
  simulation: ReturnType<typeof createSimulation>,
  steps: number,
  input = RIGHT,
) {
  for (let i = 0; i < steps; i++) simulation.step(input);
}

test("the object moves in the input direction, 2 m in 60 Simulation Steps", () => {
  const simulation = createSimulation();
  advance(simulation, 60);
  expect(simulation.state.object.x).toBeCloseTo(2);
  expect(simulation.state.object.y).toBe(0);
  expect(simulation.state.object.z).toBe(0);
});

test("running moves the object 5 m in 60 Simulation Steps, and stopping run returns to 2", () => {
  const simulation = createSimulation();
  advance(simulation, 60, RUN_RIGHT);
  expect(simulation.state.object.x).toBeCloseTo(5);
  expect(simulation.state.object.y).toBe(0);
  expect(simulation.state.object.z).toBe(0);

  advance(simulation, 60, {
    x: -1,
    z: 0,
    jump: false,
    reset: false,
    run: false,
  });
  expect(simulation.state.object.x).toBeCloseTo(3);
});

test("running without a direction does not move the object", () => {
  const simulation = createSimulation();
  advance(simulation, 60, { x: 0, z: 0, jump: false, reset: false, run: true });
  expect(simulation.state.object).toEqual({ x: 0, y: 0, z: 0 });
});

test("running diagonally is not faster than running straight", () => {
  const simulation = createSimulation();
  advance(simulation, 60, {
    x: 1,
    z: -1,
    jump: false,
    reset: false,
    run: true,
  });
  expect(simulation.state.object.x).toBeCloseTo(3.536, 3);
  expect(simulation.state.object.z).toBeCloseTo(-3.536, 3);
});

test("running stops at the edge of the ground on the ground and in the air", () => {
  const simulation = createSimulation();
  advance(simulation, 600, RUN_RIGHT);
  expect(simulation.state.object).toEqual({ x: 10, y: 0, z: 0 });

  simulation.step({ x: 1, z: 0, jump: true, reset: false, run: true });
  advance(simulation, 17, RUN_RIGHT);
  expect(simulation.state.object.x).toBe(10);
  expect(simulation.state.object.y).toBeGreaterThan(0);
  advance(simulation, 18, RUN_RIGHT);
  expect(simulation.state.object).toEqual({ x: 10, y: 0, z: 0 });

  advance(simulation, 600, {
    x: 0,
    z: -1,
    jump: false,
    reset: false,
    run: true,
  });
  expect(simulation.state.object).toEqual({ x: 10, y: 0, z: -10 });
});

test("running during a jump moves 2.5 times as far with the same height and duration", () => {
  const simulation = createSimulation();
  const heights: number[] = [];
  simulation.step({ x: 1, z: 0, jump: true, reset: false, run: true });
  heights.push(simulation.state.object.y);
  for (let step = 2; step <= 36; step++) {
    simulation.step(RUN_RIGHT);
    heights.push(simulation.state.object.y);
  }

  expect(Math.abs(Math.max(...heights) - 1.5)).toBeLessThanOrEqual(0.05);
  expect(heights[35]).toBe(0);
  expect(heights.slice(0, 35).every((y) => y > 0)).toBe(true);
  expect(simulation.state.object.x).toBeCloseTo(3);
  expect(simulation.state.object.y).toBe(0);
  expect(simulation.state.object.z).toBe(0);
});

test("moving diagonally is not faster than moving straight", () => {
  const simulation = createSimulation();
  advance(simulation, 60, {
    x: 1,
    z: -1,
    jump: false,
    reset: false,
    run: false,
  });
  expect(simulation.state.object.x).toBeCloseTo(Math.SQRT2, 3);
  expect(simulation.state.object.z).toBeCloseTo(-Math.SQRT2, 3);
});

test("the object stops at the edge of the ground, 10 units from the center", () => {
  const simulation = createSimulation();
  advance(simulation, 600, {
    x: 1,
    z: 0,
    jump: false,
    reset: false,
    run: false,
  });
  expect(simulation.state.object).toEqual({ x: 10, y: 0, z: 0 });
  advance(simulation, 600, {
    x: 0,
    z: -1,
    jump: false,
    reset: false,
    run: false,
  });
  expect(simulation.state.object).toEqual({ x: 10, y: 0, z: -10 });
});

test("a jump rises to 1.5 units and lands at exactly 0 after 36 Simulation Steps", () => {
  const simulation = createSimulation();
  expect(simulation.state.object).toEqual({ x: 0, y: 0, z: 0 });

  const heights: number[] = [];
  simulation.step(JUMP);
  heights.push(simulation.state.object.y);
  for (let step = 2; step <= 40; step++) {
    simulation.step(IDLE);
    heights.push(simulation.state.object.y);
  }

  const peak = Math.max(...heights);
  expect(Math.abs(peak - 1.5)).toBeLessThanOrEqual(0.05);

  const landedStep = heights.findIndex((y) => y === 0) + 1;
  expect(Math.abs(landedStep - 36)).toBeLessThanOrEqual(1);
  expect(heights[landedStep - 1]).toBe(0);
  expect(heights.slice(landedStep).every((y) => y === 0)).toBe(true);
  expect(simulation.state.object).toEqual({ x: 0, y: 0, z: 0 });

  // Rises quickly at the start, slows down near the top, and falls again.
  const firstStepGain = heights[0]!;
  const nearTopGain = heights[17]! - heights[16]!;
  expect(firstStepGain).toBeGreaterThan(nearTopGain);
  expect(nearTopGain).toBeGreaterThan(0);
  expect(heights[18]!).toBeLessThan(heights[17]!);
});

test("a jump request while in the air is ignored and not carried over to landing", () => {
  const simulation = createSimulation();
  simulation.step(JUMP);

  for (let step = 2; step <= 36; step++) {
    simulation.step(JUMP);
    if (step === 18) expect(simulation.state.object.y).toBeCloseTo(1.5, 2);
  }
  expect(simulation.state.object.y).toBe(0);

  // Even a request on the landing step (36) does not start a jump after landing.
  advance(simulation, 5, IDLE);
  expect(simulation.state.object.y).toBe(0);
});

test("a new press after landing starts another jump of the same height", () => {
  const simulation = createSimulation();
  simulation.step(JUMP);
  advance(simulation, 35, IDLE);
  expect(simulation.state.object.y).toBe(0);

  simulation.step(JUMP);
  advance(simulation, 17, IDLE);
  expect(Math.abs(simulation.state.object.y - 1.5)).toBeLessThanOrEqual(0.05);
  advance(simulation, 18, IDLE);
  expect(simulation.state.object.y).toBe(0);
});

test("the object steers in the air just as on the ground", () => {
  const simulation = createSimulation();
  simulation.step({ x: 1, z: 0, jump: true, reset: false, run: false });
  advance(simulation, 35, {
    x: 1,
    z: 0,
    jump: false,
    reset: false,
    run: false,
  });
  expect(simulation.state.object.y).toBe(0);
  expect(simulation.state.object.x).toBeCloseTo(1.2);
  expect(simulation.state.object.z).toBe(0);
});

test("the object stops at the edge of the ground while in the air", () => {
  const simulation = createSimulation();
  advance(simulation, 600, {
    x: 1,
    z: 0,
    jump: false,
    reset: false,
    run: false,
  });
  simulation.step({ x: 1, z: 0, jump: true, reset: false, run: false });
  advance(simulation, 17, {
    x: 1,
    z: 0,
    jump: false,
    reset: false,
    run: false,
  });
  expect(simulation.state.object.x).toBe(10);
  expect(simulation.state.object.y).toBeGreaterThan(0);
  advance(simulation, 18, {
    x: 1,
    z: 0,
    jump: false,
    reset: false,
    run: false,
  });
  expect(simulation.state.object).toEqual({ x: 10, y: 0, z: 0 });
});

test("reset returns the object from the ground to the center", () => {
  const simulation = createSimulation();
  advance(simulation, 60, {
    x: 1,
    z: 1,
    jump: false,
    reset: false,
    run: false,
  });
  expect(simulation.state.object.x).toBeGreaterThan(0);
  expect(simulation.state.object.z).toBeGreaterThan(0);

  simulation.step(RESET);
  expect(simulation.state.object).toEqual({ x: 0, y: 0, z: 0 });
});

test("reset during a jump ends the jump and returns the object to the center", () => {
  const simulation = createSimulation();
  simulation.step({ x: 1, z: 0, jump: true, reset: false, run: false });
  advance(simulation, 10, RIGHT);
  expect(simulation.state.object.x).toBeGreaterThan(0);
  expect(simulation.state.object.y).toBeGreaterThan(0);

  simulation.step(RESET);
  expect(simulation.state.object).toEqual({ x: 0, y: 0, z: 0 });

  // The ended jump does not resume on the next Simulation Step.
  simulation.step(IDLE);
  expect(simulation.state.object).toEqual({ x: 0, y: 0, z: 0 });

  // A new jump starts cleanly from the ground.
  simulation.step(JUMP);
  advance(simulation, 17, IDLE);
  expect(Math.abs(simulation.state.object.y - 1.5)).toBeLessThanOrEqual(0.05);
});

test("reset ignores movement and jump requests on its Simulation Step, then held movement resumes", () => {
  const simulation = createSimulation();
  advance(simulation, 60, RIGHT);
  expect(simulation.state.object.x).toBeCloseTo(2);

  simulation.step({ x: 1, z: -1, jump: true, reset: true, run: false });
  expect(simulation.state.object).toEqual({ x: 0, y: 0, z: 0 });

  // From the next Simulation Step on, held movement moves the object from the center without jumping.
  simulation.step(RIGHT);
  expect(simulation.state.object.x).toBeGreaterThan(0);
  expect(simulation.state.object.y).toBe(0);
  expect(simulation.state.object.z).toBe(0);
  advance(simulation, 59, RIGHT);
  expect(simulation.state.object.x).toBeCloseTo(2);
  expect(simulation.state.object.y).toBe(0);
  expect(simulation.state.object.z).toBe(0);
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

test("a jump reports a landing Simulation Event exactly once on the landing step", () => {
  const simulation = createSimulation();

  // Standing and walking report no events.
  expect(simulation.step(IDLE)).toEqual([]);
  expect(simulation.step(RIGHT)).toEqual([]);

  const eventsByStep = [simulation.step(JUMP)];
  for (let step = 2; step <= 40; step++) {
    eventsByStep.push(simulation.step(IDLE));
  }

  expect(eventsByStep.slice(0, 35).flat()).toEqual([]);
  expect(eventsByStep[35]).toEqual([
    { type: "landing", position: simulation.state.object },
  ]);
  expect(eventsByStep.slice(36).flat()).toEqual([]);

  // A second jump reports another landing event once.
  const secondJumpEvents = [simulation.step(JUMP)];
  for (let step = 2; step <= 36; step++) {
    secondJumpEvents.push(simulation.step(IDLE));
  }
  expect(secondJumpEvents.flat()).toEqual([
    { type: "landing", position: simulation.state.object },
  ]);
});

test("a landing Simulation Event carries the world position where the object landed", () => {
  const simulation = createSimulation();
  const events = [...simulation.step({ ...RIGHT, jump: true })];
  for (let step = 2; step <= 36; step++) {
    events.push(...simulation.step(RIGHT));
  }

  expect(events).toHaveLength(1);
  expect(events[0]?.type).toBe("landing");
  expect(events[0]?.position.x).toBeCloseTo(1.2);
  expect(events[0]?.position.y).toBe(0);
  expect(events[0]?.position.z).toBe(0);
});

test("reset never reports a landing Simulation Event, mid-jump, on the landing step, or on the ground", () => {
  const simulation = createSimulation();

  // Reset on the ground.
  expect(simulation.step(RESET)).toEqual([]);
  expect(simulation.step(IDLE)).toEqual([]);

  // Reset mid-jump.
  const midJumpEvents = [...simulation.step(JUMP)];
  for (let step = 2; step <= 10; step++) {
    midJumpEvents.push(...simulation.step(IDLE));
  }
  midJumpEvents.push(...simulation.step(RESET));
  for (let step = 1; step <= 40; step++) {
    midJumpEvents.push(...simulation.step(IDLE));
  }
  expect(midJumpEvents).toEqual([]);

  // Reset on the exact step that would otherwise land.
  const landingStepResetEvents = [...simulation.step(JUMP)];
  for (let step = 2; step <= 35; step++) {
    landingStepResetEvents.push(...simulation.step(IDLE));
  }
  landingStepResetEvents.push(...simulation.step(RESET));
  landingStepResetEvents.push(...simulation.step(IDLE));
  expect(landingStepResetEvents).toEqual([]);
});

test("starts facing +Z and standing still at step 0 with zero distance", () => {
  const simulation = createSimulation();
  expect(simulation.state.facing).toEqual({ x: 0, z: 1 });
  expect(simulation.state.movement).toBe("standing");
  expect(simulation.state.distance).toBe(0);
  expect(simulation.state.step).toBe(0);
});

test("faces the movement direction and reports walking or running", () => {
  const simulation = createSimulation();

  simulation.step(RIGHT);
  expect(simulation.state.facing).toEqual({ x: 1, z: 0 });
  expect(simulation.state.movement).toBe("walking");
  expect(simulation.state.distance).toBeCloseTo(2 / 60);
  expect(simulation.state.step).toBe(1);

  simulation.step({ x: 1, z: -1, jump: false, reset: false, run: true });
  expect(simulation.state.facing.x).toBeCloseTo(Math.SQRT1_2);
  expect(simulation.state.facing.z).toBeCloseTo(-Math.SQRT1_2);
  expect(simulation.state.movement).toBe("running");
  expect(simulation.state.distance).toBeCloseTo(2 / 60 + 5 / 60);
  expect(simulation.state.step).toBe(2);

  simulation.step({ x: 0, z: -1, jump: false, reset: false, run: false });
  expect(simulation.state.facing).toEqual({ x: 0, z: -1 });
  expect(simulation.state.movement).toBe("walking");
  expect(simulation.state.step).toBe(3);
});

test("keeps facing the same way when movement stops, including Shift alone or jumping in place", () => {
  const simulation = createSimulation();
  simulation.step(RIGHT);
  const movedDistance = simulation.state.distance;

  simulation.step(IDLE);
  expect(simulation.state.facing).toEqual({ x: 1, z: 0 });
  expect(simulation.state.movement).toBe("standing");
  expect(simulation.state.distance).toBe(movedDistance);
  expect(simulation.state.step).toBe(2);

  // Holding Shift without a direction does not move or change facing.
  simulation.step({ x: 0, z: 0, jump: false, reset: false, run: true });
  expect(simulation.state.facing).toEqual({ x: 1, z: 0 });
  expect(simulation.state.movement).toBe("standing");
  expect(simulation.state.distance).toBe(movedDistance);

  // Jumping in place keeps facing and counts as standing.
  simulation.step(JUMP);
  expect(simulation.state.object.y).toBeGreaterThan(0);
  expect(simulation.state.facing).toEqual({ x: 1, z: 0 });
  expect(simulation.state.movement).toBe("standing");
  expect(simulation.state.distance).toBe(movedDistance);
});

test("stopping against the ground edge stands without losing facing, while sliding along it faces the slide", () => {
  const simulation = createSimulation();
  advance(simulation, 600, RUN_RIGHT);
  expect(simulation.state.object).toEqual({ x: 10, y: 0, z: 0 });
  const edgeDistance = simulation.state.distance;
  expect(edgeDistance).toBeCloseTo(10);

  // Pushing straight into the edge produces no movement.
  simulation.step(RUN_RIGHT);
  expect(simulation.state.facing).toEqual({ x: 1, z: 0 });
  expect(simulation.state.movement).toBe("standing");
  expect(simulation.state.distance).toBe(edgeDistance);

  // Pushing diagonally along the edge moves only along -Z, at reduced speed.
  simulation.step({ x: 1, z: -1, jump: false, reset: false, run: false });
  expect(simulation.state.facing).toEqual({ x: 0, z: -1 });
  expect(simulation.state.movement).toBe("walking");
  expect(simulation.state.distance - edgeDistance).toBeCloseTo(
    (2 / 60) * Math.SQRT1_2,
  );
});

test("reset restores the first facing direction, standing movement, step and distance", () => {
  const simulation = createSimulation();
  advance(simulation, 10, RUN_RIGHT);
  expect(simulation.state.facing).toEqual({ x: 1, z: 0 });
  expect(simulation.state.movement).toBe("running");
  expect(simulation.state.distance).toBeGreaterThan(0);
  expect(simulation.state.step).toBe(10);

  // Even with movement and run active on the reset step, reset restores the initial state.
  simulation.step({ x: -1, z: 0, jump: true, reset: true, run: true });
  expect(simulation.state.facing).toEqual({ x: 0, z: 1 });
  expect(simulation.state.movement).toBe("standing");
  expect(simulation.state.distance).toBe(0);
  expect(simulation.state.step).toBe(0);
});
