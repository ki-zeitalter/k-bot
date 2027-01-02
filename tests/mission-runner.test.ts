import { readFileSync } from "node:fs";
import { afterEach, expect, test } from "vitest";
import { readMission } from "../src/mission-files/index.ts";
import {
  createMissionRunner,
  type MissionRunner,
} from "../src/mission-runner/index.ts";
import {
  createStepClock,
  OBJECT_INTERFACE_NAMES,
  type Bounds,
  type Mission,
  type SimulationInput,
} from "../src/simulation/index.ts";

const quickjsWasm = readFileSync(
  new URL(import.meta.resolve("quickjs-wasi/quickjs.wasm")),
);

const IDLE: SimulationInput = { x: 0, z: 0, jump: false, run: false };
const RIGHT: SimulationInput = { x: 1, z: 0, jump: false, run: false };
const RUN_RIGHT: SimulationInput = { x: 1, z: 0, jump: false, run: true };
const JUMP: SimulationInput = { x: 0, z: 0, jump: true, run: false };

function readTestMission(
  options: {
    bounds?: Bounds;
    androidPosition?: { x: number; y: number; z: number };
    androidRotation?: number;
    definitions?: Record<string, unknown>;
    extraObjects?: Record<string, unknown>[];
    objects?: Record<string, unknown>[];
  } = {},
) {
  const result = readMission({
    formatVersion: 1,
    id: "11111111-1111-4111-8111-111111111111",
    title: "Test mission",
    description: "Plain test mission.",
    goal: "Walk around.",
    author: "tester",
    bounds: options.bounds ?? { minX: -10, minZ: -10, maxX: 10, maxZ: 10 },
    light: {
      surroundings: { color: "#5f7f9f", strength: 0.5 },
      main: {
        direction: { x: 12, y: -20, z: -6 },
        color: "#8fb4e0",
        strength: 0.9,
      },
    },
    floor: { type: "metal-plate", tiles: [] },
    definitions: options.definitions ?? {},
    objects: options.objects ?? [
      {
        id: "android-1",
        definition: "android",
        position: options.androidPosition ?? { x: 0, y: 0, z: 0 },
        rotation: options.androidRotation ?? 0,
      },
      ...(options.extraObjects ?? []),
    ],
  });
  if (!result.ok) {
    throw new Error(`Invalid test mission: ${result.errors.join("; ")}`);
  }
  return result;
}

function makeMission(
  options: {
    bounds?: Bounds;
    androidPosition?: { x: number; y: number; z: number };
    androidRotation?: number;
    definitions?: Record<string, unknown>;
    extraObjects?: Record<string, unknown>[];
  } = {},
): Mission {
  return readTestMission(options).mission;
}

const activeRunners: MissionRunner[] = [];

afterEach(() => {
  while (activeRunners.length > 0) {
    activeRunners.pop()!.stop();
  }
});

async function startRunner(
  mission = makeMission(),
  seed = 1,
): Promise<MissionRunner> {
  const runner = createMissionRunner({ wasm: quickjsWasm });
  activeRunners.push(runner);
  await runner.start(mission, { seed });
  return runner;
}

function advance(
  runner: MissionRunner,
  steps: number,
  input: SimulationInput = RIGHT,
) {
  for (let i = 0; i < steps; i++) runner.step(input);
}

test("the android moves in the input direction, 2 m in 60 Simulation Steps", async () => {
  const runner = await startRunner();
  advance(runner, 60);
  expect(runner.state.android.position.x).toBeCloseTo(2);
  expect(runner.state.android.position.y).toBe(0);
  expect(runner.state.android.position.z).toBe(0);
});

test("running moves the android 5 m in 60 Simulation Steps, and stopping run returns to 2", async () => {
  const runner = await startRunner();
  advance(runner, 60, RUN_RIGHT);
  expect(runner.state.android.position.x).toBeCloseTo(5);
  expect(runner.state.android.position.y).toBe(0);
  expect(runner.state.android.position.z).toBe(0);

  advance(runner, 60, { x: -1, z: 0, jump: false, run: false });
  expect(runner.state.android.position.x).toBeCloseTo(3);
});

test("running without a direction does not move the android", async () => {
  const runner = await startRunner();
  advance(runner, 60, { x: 0, z: 0, jump: false, run: true });
  expect(runner.state.android.position).toEqual({ x: 0, y: 0, z: 0 });
});

test("running diagonally is not faster than running straight", async () => {
  const runner = await startRunner();
  advance(runner, 60, { x: 1, z: -1, jump: false, run: true });
  expect(runner.state.android.position.x).toBeCloseTo(3.536, 3);
  expect(runner.state.android.position.z).toBeCloseTo(-3.536, 3);
});

test("running stops at the Mission bounds on the ground and in the air", async () => {
  const runner = await startRunner();
  advance(runner, 600, RUN_RIGHT);
  expect(runner.state.android.position).toEqual({ x: 10, y: 0, z: 0 });

  runner.step({ x: 1, z: 0, jump: true, run: true });
  advance(runner, 17, RUN_RIGHT);
  expect(runner.state.android.position.x).toBe(10);
  expect(runner.state.android.position.y).toBeGreaterThan(0);
  advance(runner, 18, RUN_RIGHT);
  expect(runner.state.android.position).toEqual({ x: 10, y: 0, z: 0 });

  advance(runner, 600, { x: 0, z: -1, jump: false, run: true });
  expect(runner.state.android.position).toEqual({ x: 10, y: 0, z: -10 });
});

test("clamps the android to non-symmetric Mission bounds and starts at its instance position and rotation", async () => {
  const mission = makeMission({
    bounds: { minX: 2, minZ: -3, maxX: 8, maxZ: 5 },
    androidPosition: { x: 4, y: 0, z: 1 },
    androidRotation: 90,
  });
  const runner = await startRunner(mission);
  expect(runner.state.android.position).toEqual({ x: 4, y: 0, z: 1 });
  expect(runner.state.android.facing).toEqual({ x: 1, z: 0 });

  advance(runner, 600, RUN_RIGHT);
  expect(runner.state.android.position).toEqual({ x: 8, y: 0, z: 1 });

  advance(runner, 600, { x: -1, z: 0, jump: false, run: true });
  expect(runner.state.android.position).toEqual({ x: 2, y: 0, z: 1 });

  advance(runner, 600, { x: 0, z: -1, jump: false, run: true });
  expect(runner.state.android.position).toEqual({ x: 2, y: 0, z: -3 });

  advance(runner, 600, { x: 0, z: 1, jump: false, run: true });
  expect(runner.state.android.position).toEqual({ x: 2, y: 0, z: 5 });
});

test("running during a jump moves 2.5 times as far with the same height and duration", async () => {
  const runner = await startRunner();
  const heights: number[] = [];
  runner.step({ x: 1, z: 0, jump: true, run: true });
  heights.push(runner.state.android.position.y);
  for (let step = 2; step <= 36; step++) {
    runner.step(RUN_RIGHT);
    heights.push(runner.state.android.position.y);
  }

  expect(Math.abs(Math.max(...heights) - 1.5)).toBeLessThanOrEqual(0.05);
  expect(heights[35]).toBe(0);
  expect(heights.slice(0, 35).every((y) => y > 0)).toBe(true);
  expect(runner.state.android.position.x).toBeCloseTo(3);
  expect(runner.state.android.position.y).toBe(0);
  expect(runner.state.android.position.z).toBe(0);
});

test("moving diagonally is not faster than moving straight", async () => {
  const runner = await startRunner();
  advance(runner, 60, { x: 1, z: -1, jump: false, run: false });
  expect(runner.state.android.position.x).toBeCloseTo(Math.SQRT2, 3);
  expect(runner.state.android.position.z).toBeCloseTo(-Math.SQRT2, 3);
});

test("the android stops at the edge of the ground", async () => {
  const runner = await startRunner();
  advance(runner, 600, RIGHT);
  expect(runner.state.android.position).toEqual({ x: 10, y: 0, z: 0 });
  advance(runner, 600, { x: 0, z: -1, jump: false, run: false });
  expect(runner.state.android.position).toEqual({ x: 10, y: 0, z: -10 });
});

test("a jump rises to 1.5 units and lands at exactly 0 after 36 Simulation Steps", async () => {
  const runner = await startRunner();
  expect(runner.state.android.position).toEqual({ x: 0, y: 0, z: 0 });

  const heights: number[] = [];
  runner.step(JUMP);
  heights.push(runner.state.android.position.y);
  for (let step = 2; step <= 40; step++) {
    runner.step(IDLE);
    heights.push(runner.state.android.position.y);
  }

  const peak = Math.max(...heights);
  expect(Math.abs(peak - 1.5)).toBeLessThanOrEqual(0.05);

  const landedStep = heights.findIndex((y) => y === 0) + 1;
  expect(Math.abs(landedStep - 36)).toBeLessThanOrEqual(1);
  expect(heights[landedStep - 1]).toBe(0);
  expect(heights.slice(landedStep).every((y) => y === 0)).toBe(true);
  expect(runner.state.android.position).toEqual({ x: 0, y: 0, z: 0 });

  const firstStepGain = heights[0]!;
  const nearTopGain = heights[17]! - heights[16]!;
  expect(firstStepGain).toBeGreaterThan(nearTopGain);
  expect(nearTopGain).toBeGreaterThan(0);
  expect(heights[18]!).toBeLessThan(heights[17]!);
});

test("a jump request while in the air is ignored and not carried over to landing", async () => {
  const runner = await startRunner();
  runner.step(JUMP);

  for (let step = 2; step <= 36; step++) {
    runner.step(JUMP);
    if (step === 18)
      expect(runner.state.android.position.y).toBeCloseTo(1.5, 2);
  }
  expect(runner.state.android.position.y).toBe(0);

  advance(runner, 5, IDLE);
  expect(runner.state.android.position.y).toBe(0);
});

test("a new press after landing starts another jump of the same height", async () => {
  const runner = await startRunner();
  runner.step(JUMP);
  advance(runner, 35, IDLE);
  expect(runner.state.android.position.y).toBe(0);

  runner.step(JUMP);
  advance(runner, 17, IDLE);
  expect(Math.abs(runner.state.android.position.y - 1.5)).toBeLessThanOrEqual(
    0.05,
  );
  advance(runner, 18, IDLE);
  expect(runner.state.android.position.y).toBe(0);
});

test("the android steers in the air just as on the ground", async () => {
  const runner = await startRunner();
  runner.step({ x: 1, z: 0, jump: true, run: false });
  advance(runner, 35, RIGHT);
  expect(runner.state.android.position.y).toBe(0);
  expect(runner.state.android.position.x).toBeCloseTo(1.2);
  expect(runner.state.android.position.z).toBe(0);
});

test("the android stops at the edge of the ground while in the air", async () => {
  const runner = await startRunner();
  advance(runner, 600, RIGHT);
  runner.step({ x: 1, z: 0, jump: true, run: false });
  advance(runner, 17, RIGHT);
  expect(runner.state.android.position.x).toBe(10);
  expect(runner.state.android.position.y).toBeGreaterThan(0);
  advance(runner, 18, RIGHT);
  expect(runner.state.android.position).toEqual({ x: 10, y: 0, z: 0 });
});

test("a jump reports a landing Simulation Event exactly once on the landing step", async () => {
  const runner = await startRunner();

  expect(runner.step(IDLE).events).toEqual([]);
  expect(runner.step(RIGHT).events).toEqual([]);

  const eventsByStep = [runner.step(JUMP).events];
  for (let step = 2; step <= 40; step++) {
    eventsByStep.push(runner.step(IDLE).events);
  }

  expect(eventsByStep.slice(0, 35).flat()).toEqual([]);
  expect(eventsByStep[35]).toEqual([
    { type: "landing", position: runner.state.android.position },
  ]);
  expect(eventsByStep.slice(36).flat()).toEqual([]);

  const secondJumpEvents = [runner.step(JUMP).events];
  for (let step = 2; step <= 36; step++) {
    secondJumpEvents.push(runner.step(IDLE).events);
  }
  expect(secondJumpEvents.flat()).toEqual([
    { type: "landing", position: runner.state.android.position },
  ]);
});

test("a landing Simulation Event carries the world position where the android landed", async () => {
  const runner = await startRunner();
  const events = [...runner.step({ ...RIGHT, jump: true }).events];
  for (let step = 2; step <= 36; step++) {
    events.push(...runner.step(RIGHT).events);
  }

  expect(events).toHaveLength(1);
  const landing = events[0];
  expect(landing?.type).toBe("landing");
  if (landing?.type !== "landing") return;
  expect(landing.position.x).toBeCloseTo(1.2);
  expect(landing.position.y).toBe(0);
  expect(landing.position.z).toBe(0);
});

test("starts facing +Z and standing still at step 0 with zero distance", async () => {
  const runner = await startRunner();
  expect(runner.state.android.facing).toEqual({ x: 0, z: 1 });
  expect(runner.state.android.movement).toBe("standing");
  expect(runner.state.android.distance).toBe(0);
  expect(runner.state.step).toBe(0);
});

test("faces the movement direction and reports walking or running", async () => {
  const runner = await startRunner();

  runner.step(RIGHT);
  expect(runner.state.android.facing).toEqual({ x: 1, z: 0 });
  expect(runner.state.android.movement).toBe("walking");
  expect(runner.state.android.distance).toBeCloseTo(2 / 60);
  expect(runner.state.step).toBe(1);

  runner.step({ x: 1, z: -1, jump: false, run: true });
  expect(runner.state.android.facing.x).toBeCloseTo(Math.SQRT1_2);
  expect(runner.state.android.facing.z).toBeCloseTo(-Math.SQRT1_2);
  expect(runner.state.android.movement).toBe("running");
  expect(runner.state.android.distance).toBeCloseTo(2 / 60 + 5 / 60);
  expect(runner.state.step).toBe(2);

  runner.step({ x: 0, z: -1, jump: false, run: false });
  expect(runner.state.android.facing).toEqual({ x: 0, z: -1 });
  expect(runner.state.android.movement).toBe("walking");
  expect(runner.state.step).toBe(3);
});

test("keeps facing the same way when movement stops, including Shift alone or jumping in place", async () => {
  const runner = await startRunner();
  runner.step(RIGHT);
  const movedDistance = runner.state.android.distance;

  runner.step(IDLE);
  expect(runner.state.android.facing).toEqual({ x: 1, z: 0 });
  expect(runner.state.android.movement).toBe("standing");
  expect(runner.state.android.distance).toBe(movedDistance);
  expect(runner.state.step).toBe(2);

  runner.step({ x: 0, z: 0, jump: false, run: true });
  expect(runner.state.android.facing).toEqual({ x: 1, z: 0 });
  expect(runner.state.android.movement).toBe("standing");
  expect(runner.state.android.distance).toBe(movedDistance);

  runner.step(JUMP);
  expect(runner.state.android.position.y).toBeGreaterThan(0);
  expect(runner.state.android.facing).toEqual({ x: 1, z: 0 });
  expect(runner.state.android.movement).toBe("standing");
  expect(runner.state.android.distance).toBe(movedDistance);
});

test("stopping against the ground edge stands without losing facing, while sliding along it faces the slide", async () => {
  const runner = await startRunner();
  advance(runner, 600, RUN_RIGHT);
  expect(runner.state.android.position).toEqual({ x: 10, y: 0, z: 0 });
  const edgeDistance = runner.state.android.distance;
  expect(edgeDistance).toBeCloseTo(10);

  runner.step(RUN_RIGHT);
  expect(runner.state.android.facing).toEqual({ x: 1, z: 0 });
  expect(runner.state.android.movement).toBe("standing");
  expect(runner.state.android.distance).toBe(edgeDistance);

  runner.step({ x: 1, z: -1, jump: false, run: false });
  expect(runner.state.android.facing).toEqual({ x: 0, z: -1 });
  expect(runner.state.android.movement).toBe("walking");
  expect(runner.state.android.distance - edgeDistance).toBeCloseTo(
    (2 / 60) * Math.SQRT1_2,
  );
});

test("starting again on the same Mission runner leaves nothing behind", async () => {
  const mission = makeMission();
  const runner = createMissionRunner({ wasm: quickjsWasm });
  activeRunners.push(runner);
  await runner.start(mission, {
    seed: 123,
    initialLog: [{ step: 0, kind: "warning", text: "Loaded warning" }],
  });
  expect(runner.seed).toBe(123);
  expect(runner.log.length).toBeGreaterThanOrEqual(2);

  // Move and jump mid-air
  runner.step({ x: 1, z: 0, jump: true, run: true });
  advance(runner, 10, RUN_RIGHT);
  expect(runner.state.android.position.x).toBeGreaterThan(0);
  expect(runner.state.android.position.y).toBeGreaterThan(0);
  expect(runner.state.android.movement).toBe("running");
  expect(runner.state.step).toBe(11);

  // Start again with a new start value: position, jump, facing, distance, step, and log are all clean.
  await runner.start(mission, { seed: 456 });
  expect(runner.seed).toBe(456);
  expect(runner.state.step).toBe(0);
  expect(runner.state.android).toEqual({
    id: "android-1",
    position: { x: 0, y: 0, z: 0 },
    facing: { x: 0, z: 1 },
    movement: "standing",
    distance: 0,
  });
  expect(
    runner.log.some((entry) => entry.text.includes("Loaded warning")),
  ).toBe(false);
  expect(runner.log.some((entry) => entry.text.includes("456"))).toBe(true);

  // The ended jump does not resume or emit a landing event.
  const eventsAfterRestart = [];
  for (let i = 0; i < 40; i++) {
    eventsAfterRestart.push(...runner.step(IDLE).events);
  }
  expect(eventsAfterRestart).toEqual([]);
  expect(runner.state.android.position).toEqual({ x: 0, y: 0, z: 0 });

  // A fresh jump works normally after restarting.
  runner.step(JUMP);
  advance(runner, 17, IDLE);
  expect(runner.state.android.position.y).toBeCloseTo(1.5, 2);

  // Stop leaves nothing running.
  runner.stop();
  expect(runner.running).toBe(false);
  expect(runner.mission).toBeNull();
  expect(runner.seed).toBeNull();
  expect(runner.log).toEqual([]);
});

test("the same Mission, start value and inputs produce the exact same state, events and log", async () => {
  const mission = makeMission();
  const first = await startRunner(mission, 98765);
  const second = await startRunner(mission, 98765);

  const inputs: SimulationInput[] = [
    { x: 1, z: 0, jump: true, run: true },
    ...Array.from({ length: 35 }, () => RUN_RIGHT),
    IDLE,
  ];

  const firstEvents = inputs.flatMap((input) => first.step(input).events);
  const secondEvents = inputs.flatMap((input) => second.step(input).events);

  expect(first.state).toEqual(second.state);
  expect(firstEvents).toEqual(secondEvents);
  expect(first.log).toEqual(second.log);
});

test("exposes objects and their Parts in Simulation state", async () => {
  const mission = makeMission({
    definitions: {
      "crate-pair": {
        name: "Crate pair",
        parts: {
          left: {
            position: { x: -1, y: 0, z: 0 },
            rotation: 0,
            model: "supply-crate",
            shapes: [],
            blocks: true,
            blocksView: true,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
          right: {
            position: { x: 1, y: 0, z: 2 },
            rotation: 90,
            model: "supply-crate",
            shapes: [],
            blocks: true,
            blocksView: true,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
        },
        builtIn: {},
        properties: {},
        actions: {},
        code: [],
      },
    },
    extraObjects: [
      {
        id: "pair-1",
        definition: "crate-pair",
        position: { x: 3, y: 0, z: -2 },
        rotation: 90,
      },
    ],
  });

  const runner = await startRunner(mission);
  const pair = runner.state.objects.find((o) => o.id === "pair-1");
  expect(pair).toMatchObject({
    id: "pair-1",
    definition: "crate-pair",
    position: { x: 3, y: 0, z: -2 },
    rotation: 90,
    visible: true,
  });
  expect(pair?.parts["left"]).toMatchObject({
    position: { x: -1, y: 0, z: 0 },
    rotation: 0,
    model: "supply-crate",
  });
  expect(pair?.parts["right"]).toMatchObject({
    position: { x: 1, y: 0, z: 2 },
    rotation: 90,
    model: "supply-crate",
  });
});

test.each([30, 60, 144])(
  "one second at %i frames per second is 60 Simulation Steps",
  (fps) => {
    const clock = createStepClock();
    let steps = 0;
    for (let frame = 0; frame < fps; frame++) steps += clock.stepsDue(1 / fps);
    expect(steps + clock.stepsDue(0.001)).toBe(60);
  },
);

test("on a PC that is too slow, uncatchable time is dropped and never a Simulation Step", async () => {
  const clock = createStepClock();
  // After a huge pause, at most 0.25 s (15 steps) is caught up and the rest is dropped.
  expect(clock.stepsDue(3600)).toBe(15);
  expect(clock.stepsDue(0.001)).toBe(0);

  // Repeated slow frames (0.5 s each) drop 0.25 s per frame while advancing sequentially step by step.
  const slowClock = createStepClock();
  const slowRunner = await startRunner();
  const fastRunner = await startRunner();

  let totalSteps = 0;
  for (let frame = 0; frame < 4; frame++) {
    const due = slowClock.stepsDue(0.5);
    expect(due).toBe(15);
    for (let i = 0; i < due; i++) {
      slowRunner.step(RIGHT);
      totalSteps += 1;
      expect(slowRunner.state.step).toBe(totalSteps);
    }
  }
  expect(totalSteps).toBe(60);

  // Compare with 60 individual steps at 60 fps: identical result, zero skipped steps.
  advance(fastRunner, 60, RIGHT);
  expect(slowRunner.state).toEqual(fastRunner.state);

  // Negative elapsed time never goes backwards, and reset clears any leftover fraction.
  expect(slowClock.stepsDue(-1)).toBe(0);
  slowClock.stepsDue(0.01);
  expect(slowClock.fraction).toBeCloseTo(0.6);
  slowClock.reset();
  expect(slowClock.fraction).toBe(0);
  expect(slowClock.stepsDue(0.01)).toBe(0);
  expect(slowClock.fraction).toBeCloseTo(0.6);
});

test("a door opens and closes by itself through Object Code reacting to MISSION_STARTED", async () => {
  const mission = makeMission({
    definitions: {
      "auto-door": {
        name: "Automatic door",
        parts: {
          leaf: {
            position: { x: 0, y: 0.5, z: 1 },
            rotation: 0,
            model: "supply-crate",
            shapes: [],
            blocks: true,
            blocksView: true,
            walkable: false,
            routesLeadThrough: true,
            floorType: null,
            light: null,
          },
        },
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          "  behave(async () => {",
          "    await wait(0.5);",
          "    const opened = await self.parts.leaf.moveTo({ x: 2 }, 1);",
          '    log("opened", opened);',
          "    await wait(0.5);",
          "    const closed = await self.parts.leaf.moveTo({ x: 0 }, 1);",
          '    log("closed", closed);',
          "  });",
          "});",
        ],
      },
    },
    extraObjects: [
      {
        id: "door-1",
        definition: "auto-door",
        position: { x: 3, y: 0, z: -2 },
        rotation: 90,
      },
    ],
  });

  const runner = createMissionRunner({ wasm: quickjsWasm });
  await runner.start(mission, { seed: 1 });

  const leafPosition = () =>
    runner.state.objects.find((o) => o.id === "door-1")!.parts["leaf"]!
      .position;

  // Step 0: before mission started runs, leaf is at its initial position.
  expect(leafPosition()).toEqual({ x: 0, y: 0.5, z: 1 });

  // During the initial 0.5 s wait (steps 1..30), leaf stays shut.
  advance(runner, 30, IDLE);
  expect(leafPosition()).toEqual({ x: 0, y: 0.5, z: 1 });

  // Step 31 resumes wait and starts moveTo({ x: 2 }, 1) (60 steps: steps 31..90).
  // Halfway through (after 30 steps of movement -> step 60), x is 1 while y and z are untouched.
  advance(runner, 30, IDLE);
  expect(leafPosition().x).toBeCloseTo(1);
  expect(leafPosition().y).toBe(0.5);
  expect(leafPosition().z).toBe(1);

  // After 30 more steps (step 90), leaf reaches x = 2.
  advance(runner, 30, IDLE);
  expect(leafPosition()).toEqual({ x: 2, y: 0.5, z: 1 });

  // Step 91 resumes moveTo with true and logs "opened true", then waits 0.5 s (steps 91..120).
  const step91 = runner.step(IDLE);
  expect(step91.log).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        step: 91,
        kind: "code",
        text: "opened true",
        object: "door-1",
        definition: "auto-door",
      }),
    ]),
  );

  // Still open during the second wait.
  advance(runner, 29, IDLE);
  expect(leafPosition()).toEqual({ x: 2, y: 0.5, z: 1 });

  // Step 121 starts closing (steps 121..180); step 180 reaches x = 0, step 181 logs "closed true".
  advance(runner, 60, IDLE);
  expect(leafPosition()).toEqual({ x: 0, y: 0.5, z: 1 });

  const step181 = runner.step(IDLE);
  expect(step181.log).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        step: 181,
        kind: "code",
        text: "closed true",
        object: "door-1",
        definition: "auto-door",
      }),
    ]),
  );
  runner.stop();
});

function doorDefinition(
  code: string[],
  partPosition = { x: 1, y: 2, z: 3 },
): Record<string, unknown> {
  return {
    name: "Door",
    parts: {
      leaf: {
        position: partPosition,
        rotation: 0,
        model: "supply-crate",
        shapes: [],
        blocks: true,
        blocksView: true,
        walkable: false,
        routesLeadThrough: true,
        floorType: null,
        light: null,
      },
      side: {
        position: { x: -1, y: 0, z: 0 },
        rotation: 0,
        model: "supply-crate",
        shapes: [],
        blocks: false,
        blocksView: false,
        walkable: false,
        routesLeadThrough: false,
        floorType: null,
        light: null,
      },
    },
    builtIn: {},
    properties: {},
    actions: {},
    code,
  };
}

test("moveTo changes only named coordinates relative to the object, returns true when finished and false when replaced", async () => {
  const mission = makeMission({
    definitions: {
      mover: doorDefinition([
        "on(MISSION_STARTED, async () => {",
        "  const done = await self.parts.leaf.moveTo({ y: 5 }, 0.5);",
        '  log("first", done);',
        "  const replaced = self.parts.leaf.moveTo({ x: 9 }, 1);",
        "  await wait(0.25);",
        "  const second = self.parts.leaf.moveTo({ z: -4 }, 0.5);",
        '  log("replaced", await replaced);',
        '  log("second", await second);',
        "});",
      ]),
    },
    extraObjects: [
      {
        id: "mover-1",
        definition: "mover",
        position: { x: 5, y: 0, z: -3 },
        rotation: 90,
      },
    ],
  });

  const runner = await startRunner(mission);
  const leaf = () =>
    runner.state.objects.find((o) => o.id === "mover-1")!.parts["leaf"]!
      .position;

  // Step 1..30: move y from 2 to 5; x=1 and z=3 stay untouched; object world position stays (5, 0, -3).
  advance(runner, 30, IDLE);
  expect(leaf()).toEqual({ x: 1, y: 5, z: 3 });
  expect(
    runner.state.objects.find((o) => o.id === "mover-1")!.position,
  ).toEqual({ x: 5, y: 0, z: -3 });

  // Step 31 resumes first move with true, starts move toward x=9 (60 steps), waits 0.25s (15 steps).
  const step31 = runner.step(IDLE);
  expect(step31.log.some((e) => e.text === "first true")).toBe(true);

  // During the 15-step wait (steps 31..45), x moves from 1 toward 9 by 15/60 * 8 = 2 -> x = 3.
  advance(runner, 14, IDLE);
  expect(leaf().x).toBeCloseTo(3);

  // Step 46 replaces the x-movement with a z-movement to -4 (30 steps) from x=3, y=5, z=3.
  // Step 47 receives the false resolution for the replaced movement; steps 46..75 finish z -> -4.
  advance(runner, 2, IDLE);
  expect(runner.log.some((e) => e.text === "replaced false")).toBe(true);

  advance(runner, 30, IDLE);
  expect(leaf().x).toBeCloseTo(3);
  expect(leaf().y).toBe(5);
  expect(leaf().z).toBe(-4);
  expect(runner.log.some((e) => e.text === "second true")).toBe(true);
});

test("every wait lasts at least one Simulation Step, preventing zero-delay loops from blocking", async () => {
  const mission = makeMission({
    definitions: {
      looper: doorDefinition([
        "on(MISSION_STARTED, async () => {",
        "  for (let i = 1; i <= 4; i++) {",
        '    log("tick", i);',
        "    await wait(i === 1 ? 0 : i === 2 ? -1 : 0.001);",
        "  }",
        "  const instant = await self.parts.leaf.moveTo({ x: 4 }, 0);",
        '  log("instant", instant);',
        "});",
      ]),
    },
    extraObjects: [
      { id: "looper-1", definition: "looper", position: { x: 0, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);

  // Step 1: tick 1, wait(0) -> 1 step.
  expect(runner.step(IDLE).log.filter((e) => e.kind === "code")).toMatchObject([
    { step: 1, text: "tick 1" },
  ]);
  // Step 2: tick 2, wait(-1) -> 1 step.
  expect(runner.step(IDLE).log.filter((e) => e.kind === "code")).toMatchObject([
    { step: 2, text: "tick 2" },
  ]);
  // Step 3: tick 3, wait(0.001) -> 1 step.
  expect(runner.step(IDLE).log.filter((e) => e.kind === "code")).toMatchObject([
    { step: 3, text: "tick 3" },
  ]);
  // Step 4: tick 4, wait(0.001) -> 1 step.
  expect(runner.step(IDLE).log.filter((e) => e.kind === "code")).toMatchObject([
    { step: 4, text: "tick 4" },
  ]);
  // Step 5: moveTo({ x: 4 }, 0) moves to x = 4 in phase 3 of step 5, resolves in step 6.
  runner.step(IDLE);
  expect(
    runner.state.objects.find((o) => o.id === "looper-1")!.parts["leaf"]!
      .position.x,
  ).toBe(4);
  expect(runner.step(IDLE).log.filter((e) => e.kind === "code")).toMatchObject([
    { step: 6, text: "instant true" },
  ]);
});

test("behave ends the previous Routine together with the movements it waits for", async () => {
  const mission = makeMission({
    definitions: {
      interruptible: doorDefinition(
        [
          "on(MISSION_STARTED, async () => {",
          "  self.parts.side.moveTo({ x: 3 }, 1);",
          "  behave(async () => {",
          '    log("routine-1-start");',
          "    await self.parts.leaf.moveTo({ x: 4 }, 2);",
          '    log("routine-1-should-not-run");',
          "  });",
          "  await wait(0.5);",
          "  behave(async () => {",
          '    log("routine-2-start");',
          "    await wait(0.25);",
          '    log("routine-2-done");',
          "  });",
          "});",
        ],
        { x: 0, y: 0, z: 0 },
      ),
    },
    extraObjects: [
      {
        id: "door-1",
        definition: "interruptible",
        position: { x: 0, y: 0, z: 0 },
      },
    ],
  });

  const runner = await startRunner(mission);
  const leafX = () =>
    runner.state.objects.find((o) => o.id === "door-1")!.parts["leaf"]!.position
      .x;
  const sideX = () =>
    runner.state.objects.find((o) => o.id === "door-1")!.parts["side"]!.position
      .x;

  // Steps 1..30: routine 1 moves leaf from 0 toward 4 (at 2 m/s -> x = 1 after 30 steps).
  advance(runner, 30, IDLE);
  expect(leafX()).toBeCloseTo(1);
  expect(runner.state.movements).toHaveLength(2);

  // Step 31: handler's wait(0.5) resumes and calls behave(routine 2), ending routine 1 and its leaf movement
  // while leaving the handler's own side movement untouched.
  runner.step(IDLE);
  expect(runner.state.movements).toHaveLength(1);
  expect(leafX()).toBeCloseTo(1);

  // Run well past the original 2 s movement duration: leaf stays at 1, side finishes at 3, routine 1 never resumes.
  advance(runner, 120, IDLE);
  expect(leafX()).toBeCloseTo(1);
  expect(sideX()).toBe(3);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e) => e.text);
  expect(codeLogs).toEqual([
    "routine-1-start",
    "routine-2-start",
    "routine-2-done",
  ]);
});

test("behave cancels a queued resume from the previous Routine on the same step", async () => {
  const mission = makeMission({
    definitions: {
      canceller: doorDefinition([
        "on(MISSION_STARTED, async () => {",
        "  await wait(1 / 60);",
        "  behave(async () => {",
        '    log("winner");',
        "  });",
        "});",
        "on(MISSION_STARTED, () => {",
        "  behave(async () => {",
        "    await wait(1 / 60);",
        '    log("stale-should-not-run");',
        "  });",
        "});",
      ]),
    },
    extraObjects: [
      { id: "c-1", definition: "canceller", position: { x: 0, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  advance(runner, 5, IDLE);
  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e) => e.text);
  expect(codeLogs).toEqual(["winner"]);
});

test("each instance runs its definition once in its own function before MISSION_STARTED, and self.on ignores senderless events", async () => {
  const mission = makeMission({
    definitions: {
      counter: doorDefinition([
        "let count = 0;",
        'log("init");',
        "on(MISSION_STARTED, () => {",
        "  count += 1;",
        '  log("started", count);',
        "});",
        "self.on(MISSION_STARTED, () => {",
        '  log("self-on-should-not-fire-without-sender");',
        "});",
      ]),
    },
    extraObjects: [
      { id: "first", definition: "counter", position: { x: 0, y: 0, z: 0 } },
      { id: "second", definition: "counter", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  // Before step 1, both instances have run init in Mission file order.
  expect(
    runner.log
      .filter((e) => e.kind === "code")
      .map((e) => [e.step, e.object, e.text]),
  ).toEqual([
    [0, "first", "init"],
    [0, "second", "init"],
  ]);

  // Step 1 delivers MISSION_STARTED in Mission file order; each instance has its own count = 1.
  runner.step(IDLE);
  expect(
    runner.log
      .filter((e) => e.kind === "code")
      .map((e) => [e.step, e.object, e.text]),
  ).toEqual([
    [0, "first", "init"],
    [0, "second", "init"],
    [1, "first", "started 1"],
    [1, "second", "started 1"],
  ]);
});

test("Object Code cannot reach page or network, built-ins and interface are frozen, and Error subclasses still work", async () => {
  const mission = makeMission({
    definitions: {
      attacker: doorDefinition([
        "on(MISSION_STARTED, () => {",
        '  const missing = ["window", "document", "fetch", "XMLHttpRequest", "WebSocket", "Date", "performance", "process"]',
        '    .every((name) => typeof globalThis[name] === "undefined");',
        '  log("isolated", missing);',
        "  const attempts = [",
        "    () => { Array.prototype.push = () => 999; },",
        "    () => { Object.prototype.polluted = true; },",
        "    () => { Math.random = () => 0.5; },",
        "    () => { Promise.prototype.then = () => {}; },",
        "    () => { globalThis.leaked = 1; },",
        '    () => { Error.prototype.name = "Hacked"; },',
        "    () => { (async () => {}).constructor.prototype.x = 1; },",
        "    () => { Object.getPrototypeOf([][Symbol.iterator]()).x = 1; },",
        "    () => { self.on = () => {}; },",
        "    () => { self.parts.leaf = null; },",
        "    () => { self.parts.leaf.moveTo = () => {}; },",
        "    () => { self.extra = 1; },",
        "  ];",
        "  let blocked = 0;",
        "  for (const fn of attempts) {",
        "    try { fn(); } catch { blocked += 1; }",
        "  }",
        '  log("blocked", blocked, attempts.length);',
        "  class DoorError extends Error {",
        '    constructor(msg) { super(msg); this.name = "DoorError"; }',
        "  }",
        '  const err = new DoorError("jammed");',
        '  log("subclass", err.name, Error.prototype.name);',
        "});",
      ]),
      bystander: doorDefinition([
        "on(MISSION_STARTED, () => {",
        "  const list = [1];",
        "  list.push(2);",
        '  log("clean", list.length, "polluted" in {}, "leaked" in globalThis);',
        "});",
      ]),
    },
    extraObjects: [
      { id: "att-1", definition: "attacker", position: { x: 0, y: 0, z: 0 } },
      { id: "bys-1", definition: "bystander", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  runner.step(IDLE);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e): readonly [string | undefined, string] => [e.object, e.text]);
  expect(codeLogs).toEqual([
    ["att-1", "isolated true"],
    ["att-1", "blocked 12 12"],
    ["att-1", "subclass DoorError Error"],
    ["bys-1", "clean 2 false false"],
  ]);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("syntax errors and runtime mistakes are logged with object and line and leave other handlers and objects running", async () => {
  const mission = makeMission({
    definitions: {
      brokenSyntax: doorDefinition(["const bad = ;"]),
      throwsOnce: doorDefinition([
        "on(MISSION_STARTED, () => {",
        '  throw new Error("boom");',
        "});",
        "on(MISSION_STARTED, () => {",
        '  log("second-handler-still-ran");',
        "});",
      ]),
      survivor: doorDefinition([
        "on(MISSION_STARTED, async () => {",
        "  const small = [3, 1, 2].toSorted();",
        "  const spread = [...small];",
        "  await wait(1 / 60);",
        '  log("survivor-ok", spread.join(","));',
        "});",
      ]),
    },
    extraObjects: [
      {
        id: "syn-1",
        definition: "brokenSyntax",
        position: { x: 0, y: 0, z: 0 },
      },
      { id: "err-1", definition: "throwsOnce", position: { x: 1, y: 0, z: 0 } },
      { id: "ok-1", definition: "survivor", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  expect(
    runner.log.some(
      (e) => e.kind === "error" && e.object === "syn-1" && e.line === 1,
    ),
  ).toBe(true);

  advance(runner, 3, IDLE);

  expect(
    runner.log.some(
      (e) => e.kind === "error" && e.object === "err-1" && e.line === 2,
    ),
  ).toBe(true);
  expect(runner.state.disabledObjects).toEqual([]);
  expect(
    runner.log.filter((e) => e.kind === "code").map((e) => [e.object, e.text]),
  ).toEqual([
    ["err-1", "second-handler-still-ran"],
    ["ok-1", "survivor-ok 1,2,3"],
  ]);
});

test("endless loops, huge sorts, spread loops and out-of-memory switch off only the offending object", async () => {
  const mission = makeMission({
    definitions: {
      infiniteLoop: doorDefinition([
        "on(MISSION_STARTED, () => {",
        "  while (true) {}",
        "});",
      ]),
      hugeSort: doorDefinition([
        "on(MISSION_STARTED, () => {",
        "  const big = new Array(300000).fill(1);",
        "  big.sort();",
        '  log("sort-should-not-finish");',
        "});",
      ]),
      spreadLoop: doorDefinition([
        "on(MISSION_STARTED, () => {",
        "  const list = [];",
        "  for (let i = 0; i < 5000; i++) list.push(i);",
        "  for (let i = 0; i < 1000; i++) {",
        "    const copy = [...list];",
        "    if (copy.length === 0) break;",
        "  }",
        '  log("spread-should-not-finish");',
        "});",
      ]),
      oomHog: doorDefinition([
        "on(MISSION_STARTED, () => {",
        "  const chunks = [];",
        "  while (true) chunks.push([1, 2, 3]);",
        "});",
      ]),
      survivor: doorDefinition([
        "on(MISSION_STARTED, async () => {",
        "  await wait(1 / 60);",
        '  log("survivor-ok");',
        "});",
      ]),
    },
    extraObjects: [
      {
        id: "loop-1",
        definition: "infiniteLoop",
        position: { x: 0, y: 0, z: 0 },
      },
      { id: "sort-1", definition: "hugeSort", position: { x: 1, y: 0, z: 0 } },
      {
        id: "spread-1",
        definition: "spreadLoop",
        position: { x: 2, y: 0, z: 0 },
      },
      { id: "oom-1", definition: "oomHog", position: { x: 3, y: 0, z: 0 } },
      { id: "ok-1", definition: "survivor", position: { x: 4, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  advance(runner, 3, IDLE);

  const errors = runner.log.filter((e) => e.kind === "error");
  for (const offender of ["loop-1", "sort-1", "spread-1", "oom-1"]) {
    expect(errors.some((e) => e.object === offender)).toBe(true);
    expect(runner.state.disabledObjects).toContain(offender);
  }
  expect(errors.find((e) => e.object === "oom-1")?.text).toMatch(
    /out of memory/,
  );
  expect(runner.state.disabledObjects).not.toContain("ok-1");
  expect(
    runner.log.filter((e) => e.kind === "code").map((e) => [e.object, e.text]),
  ).toEqual([["ok-1", "survivor-ok"]]);
});

test("same Mission, start value and inputs produce identical states, events and log with Object Code and Math.random", async () => {
  const mission = makeMission({
    definitions: {
      randomDoor: doorDefinition(
        [
          "on(MISSION_STARTED, () => {",
          "  behave(async () => {",
          "    const r1 = Math.random();",
          "    const r2 = Math.random();",
          "    log(r1.toFixed(6), r2.toFixed(6));",
          "    await wait(0.1);",
          "    await self.parts.leaf.moveTo({ x: 1 + r1 }, 0.2);",
          '    log("done", Math.random().toFixed(6));',
          "  });",
          "});",
        ],
        { x: 0, y: 0, z: 0 },
      ),
    },
    extraObjects: [
      {
        id: "r-door",
        definition: "randomDoor",
        position: { x: 0, y: 0, z: 0 },
      },
    ],
  });

  const first = await startRunner(mission, 777);
  const second = await startRunner(mission, 777);
  const different = await startRunner(mission, 888);

  const inputs: SimulationInput[] = [
    { x: 1, z: 0, jump: true, run: false },
    ...Array.from({ length: 39 }, () => RIGHT),
  ];

  const firstEvents = inputs.flatMap((input) => first.step(input).events);
  const secondEvents = inputs.flatMap((input) => second.step(input).events);
  inputs.forEach((input) => different.step(input));

  expect(first.state).toEqual(second.state);
  expect(firstEvents).toEqual(secondEvents);
  expect(first.log).toEqual(second.log);
  expect(first.state.objects).not.toEqual(different.state.objects);
});

test("queue, movements, waiting times and random generator state are plain saveable data", async () => {
  const mission = makeMission({
    definitions: {
      busy: doorDefinition(
        [
          "on(MISSION_STARTED, () => {",
          "  behave(async () => {",
          "    self.parts.leaf.moveTo({ x: 2 }, 1);",
          "    await wait(0.5);",
          "  });",
          "});",
        ],
        { x: 0, y: 0, z: 0 },
      ),
    },
    extraObjects: [
      { id: "busy-1", definition: "busy", position: { x: 0, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission, 42);
  // Step 0 has MISSION_STARTED in the plain-data queue.
  expect(runner.state.queue).toEqual([
    { kind: "event", name: "mission started", sender: null, values: {} },
  ]);

  // After step 1, both a Part movement and a wait are tracked in plain data.
  runner.step(IDLE);
  expect(runner.state.movements).toHaveLength(1);
  expect(runner.state.waits).toHaveLength(1);
  expect(JSON.parse(JSON.stringify(runner.state))).toEqual(runner.state);
});

test("the built-in Automatic door Mission opens and closes its door in Node with the real interpreter", async () => {
  const raw = readFileSync(
    new URL("../missions/automatic-door.json", import.meta.url),
    "utf8",
  );
  const parsed = readMission(raw);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(parsed.warnings).toEqual([]);

  const runner = await startRunner(parsed.mission, 1);
  const leafX = () =>
    runner.state.objects.find((o) => o.id === "door-1")!.parts["leaf"]!.position
      .x;

  expect(leafX()).toBe(0);
  // Wait 0.5 s (30 steps) + open over 1 s (60 steps) -> open at x = 2.5 on step 90.
  advance(runner, 90, IDLE);
  expect(leafX()).toBe(2.5);

  // Resume + wait 1 s (60 steps) + close over 1 s (60 steps) -> closed at x = 0 on step 210.
  advance(runner, 121, IDLE);
  expect(leafX()).toBe(0);

  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
  expect(
    runner.log.filter((e) => e.kind === "code").map((e) => e.text),
  ).toEqual(["Door opened", "Door closed"]);
});

/** Runs one object for each piece of Object Code, named "o-0", "o-1" and so on, in this order. */
async function runObjectCode(codes: string[][], steps: number) {
  const runner = await startRunner(
    makeMission({
      definitions: Object.fromEntries(
        codes.map((code, index) => [
          `d-${index}`,
          doorDefinition(code, { x: 0, y: 0, z: 0 }),
        ]),
      ),
      extraObjects: codes.map((_code, index) => ({
        id: `o-${index}`,
        definition: `d-${index}`,
        position: { x: index, y: 0, z: 0 },
      })),
    }),
  );
  advance(runner, steps, IDLE);
  const texts = (kind: string, object: string) =>
    runner.log
      .filter((e) => e.kind === kind && e.object === object)
      .map((e) => e.text);
  return { runner, texts };
}

const onStart = (...lines: string[]) => [
  "on(MISSION_STARTED, async () => {",
  ...lines,
  "});",
];

const BYSTANDER = onStart(
  'log("started");',
  "await wait(0);",
  'log("went on");',
);

test.each([
  ["Array.prototype.with", "list.with(0, 1)"],
  ["Array.prototype.unshift", "list.unshift(1); list.shift()"],
  ["Array.prototype.flat", "[list, list].flat()"],
  ["a typed array from a list", "new Uint8Array(list)"],
  ["an empty typed array", "new Uint8Array(100000)"],
  [
    "Object.getOwnPropertyDescriptors",
    "Object.getOwnPropertyDescriptors(list)",
  ],
  ["Object.isFrozen", "Object.isFrozen(Object.freeze(list.slice()))"],
  ["Reflect.ownKeys", "Reflect.ownKeys(list)"],
  ["Math.max.apply", "Math.max.apply(null, list)"],
  ["JSON.stringify of what it leaves out", "JSON.stringify({ hidden })"],
  ["String.prototype.normalize", "text.normalize()"],
  ["String.prototype.toLocaleUpperCase", "text.toLocaleUpperCase()"],
  ["String.prototype.startsWith", "text.startsWith(text)"],
  ["String.prototype.trimLeft", "text.trimLeft()"],
  ["encodeURIComponent", "encodeURIComponent(text)"],
  ["Number", "Number(text)"],
  ["log", "log(text)"],
])("an endless loop around %s is stopped", async (_name, call) => {
  const { runner, texts } = await runObjectCode(
    [
      onStart(
        "const list = [];",
        "for (let i = 0; i < 50000; i++) list.push(i);",
        "const hidden = {};",
        "for (let i = 0; i < 5000; i++) hidden[`key${i}`] = undefined;",
        'const text = "1".repeat(50000);',
        `while (true) { ${call}; }`,
      ),
      BYSTANDER,
    ],
    2,
  );
  expect(texts("error", "o-0")).toEqual(["InternalError: interrupted"]);
  expect(runner.state.disabledObjects).toEqual(["o-0"]);
  expect(texts("code", "o-1")).toEqual(["started", "went on"]);
});

test("counting built-in functions still behave as usual, and ordinary work on lists and texts is not stopped", async () => {
  const { runner, texts } = await runObjectCode(
    [
      onStart(
        "const list = Array.from({ length: 1000 }, (_, i) => i);",
        "class Queue extends Array {}",
        "const queue = Queue.from(list);",
        "let sum = 0;",
        "while (queue.length > 0) sum += queue.shift();",
        "log(sum, queue instanceof Queue, [].constructor === Array);",
        'const text = "lorem ipsum ".repeat(100);',
        'log(text.replace(/o/g, "0").split(" ").length, text.match(/i/g).length);',
        "log([[1, [2]]].flat(Infinity), new Uint8Array([1, 2]).map((x) => x * 2).join());",
        'log(JSON.stringify({ a: [1], f() {} }), JSON.stringify({ a: 1, b: 2 }, ["a"]));',
        'log(Number("12"), new RegExp("a+").exec("baa")[0], Math.max(...list));',
      ),
    ],
    1,
  );
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
  expect(texts("code", "o-0")).toEqual([
    "499500 true true",
    "201 100",
    "[1,2] 2,4",
    '{"a":[1]} {"a":1}',
    "12 aa 999",
  ]);
});

test("a text that grows without end switches its object off, even if the code tries to catch it", async () => {
  const { runner, texts } = await runObjectCode(
    [
      onStart(
        'let text = "x".repeat(1000);',
        "try { while (true) text += text; } catch { log('caught'); }",
      ),
      BYSTANDER,
    ],
    2,
  );
  expect(texts("error", "o-0")).toEqual(["InternalError: string too long"]);
  expect(texts("code", "o-0")).toEqual([]);
  expect(runner.state.disabledObjects).toEqual(["o-0"]);
  expect(texts("code", "o-1")).toEqual(["started", "went on"]);
});

test("what a stopped object leaves behind never runs in the turn of the next one", async () => {
  const { runner, texts } = await runObjectCode(
    [
      onStart(
        "for (let i = 0; i < 2; i++) Promise.resolve().then(() => { while (true) {} });",
      ),
      onStart(
        "const fork = () => { Promise.resolve().then(fork); Promise.resolve().then(fork); };",
        "fork();",
      ),
      BYSTANDER,
    ],
    2,
  );
  expect(runner.state.disabledObjects).toEqual(["o-0", "o-1"]);
  expect(texts("error", "o-2")).toEqual([]);
  expect(texts("code", "o-2")).toEqual(["started", "went on"]);
});

test.each([
  ["a closed bracket", "}); while (true) {} (function () {"],
  ["a comma", "}, (() => { while (true) {} })(), function () {"],
  ["a property", "}[(() => { while (true) {} })()] = function () {"],
])(
  "code that closes its own function with %s does not run while it is compiled",
  async (_name, line) => {
    const { runner, texts } = await runObjectCode([[line], BYSTANDER], 2);
    expect(texts("error", "o-0")).toEqual([
      expect.stringMatching(/^SyntaxError: /),
    ]);
    expect(runner.state.disabledObjects).toEqual([]);
    expect(texts("code", "o-1")).toEqual(["started", "went on"]);
  },
);

test("the hidden prototypes of iterators are frozen for all objects", async () => {
  const { texts } = await runObjectCode(
    [
      [
        "const samples = {",
        "  helper: [1].values().map((x) => x),",
        "  wrapped: Iterator.from({ next() {} }),",
        "  concatenated: Iterator.concat([1]),",
        "  zipped: Iterator.zip([[1]]),",
        "  list: [1].values(),",
        '  text: "a"[Symbol.iterator](),',
        "  map: new Map().values(),",
        "  set: new Set().values(),",
        '  matches: "a".matchAll(/a/g),',
        "};",
        "for (const [name, sample] of Object.entries(samples)) {",
        "  const prototype = Object.getPrototypeOf(sample);",
        "  if (!Object.isFrozen(prototype)) log(name);",
        "  try { prototype.next = () => ({ done: true }); } catch {}",
        "}",
      ],
      onStart("log([1, 2].values().map((x) => x).toArray().length);"),
    ],
    1,
  );
  expect(texts("code", "o-0")).toEqual([]);
  expect(texts("code", "o-1")).toEqual(["2"]);
});

test("a mistake in an async function called without await is logged with its line, and a caught one is not", async () => {
  const { runner, texts } = await runObjectCode(
    [
      [
        "async function open(text) {",
        "  await wait(0);",
        "  throw new Error(text);",
        "}",
        "on(MISSION_STARTED, async () => {",
        '  open("lost");',
        '  try { await open("caught"); } catch (error) { log(error.message); }',
        '  await open("later").catch((error) => log(error.message));',
        "});",
      ],
    ],
    4,
  );
  expect(runner.log.filter((e) => e.kind === "error")).toMatchObject([
    { object: "o-0", line: 3, text: "Error: lost" },
  ]);
  expect(texts("code", "o-0")).toEqual(["caught", "later"]);
  expect(runner.state.disabledObjects).toEqual([]);
});

test("behave also ends a Routine that waits for a promise of other code", async () => {
  const { runner, texts } = await runObjectCode(
    [
      [
        "let release;",
        "const gate = new Promise((resolve) => { release = resolve; });",
        "on(MISSION_STARTED, async () => {",
        "  behave(async () => {",
        "    await gate;",
        '    log("first went on");',
        "    await wait(0.1);",
        '    log("first should have ended");',
        "    await self.parts.leaf.moveTo({ x: 5 }, 0);",
        "  });",
        "  await wait(0);",
        "  release();",
        "  await wait(0.05);",
        '  log("handler keeps its own waits");',
        '  behave(async () => { await wait(0.2); log("second done"); });',
        "});",
      ],
    ],
    60,
  );
  expect(texts("code", "o-0")).toEqual([
    "first went on",
    "handler keeps its own waits",
    "second done",
  ]);
  expect(runner.state.objects.at(-1)?.parts["leaf"]?.position.x).toBe(0);
});

test("a Routine that has ended can no longer wait, move Parts, log or start another Routine", async () => {
  const { runner, texts } = await runObjectCode(
    [
      [
        "let release;",
        "const gate = new Promise((resolve) => { release = resolve; });",
        "on(MISSION_STARTED, async () => {",
        "  behave(async () => {",
        "    await gate;",
        '    log("ended");',
        '    behave(() => log("started by an ended Routine"));',
        "  });",
        "  await wait(0);",
        "  behave(async () => {",
        '    behave(async () => { await wait(0.1); log("last"); });',
        "    await self.parts.leaf.moveTo({ x: 5 }, 0);",
        "  });",
        "  await wait(0);",
        "  release();",
        "});",
      ],
    ],
    30,
  );
  expect(texts("code", "o-0")).toEqual(["last"]);
  expect(runner.state.objects.at(-1)?.parts["leaf"]?.position.x).toBe(0);
});

test("a Mission with logged details (missing Asset, missing Floor Type, broken reference, unknown Property) still starts and runs in MissionRunner", async () => {
  const parsed = readMission(
    JSON.stringify({
      formatVersion: 1,
      id: "33333333-3333-4333-8333-333333333333",
      title: "Unfinished mission",
      description: "Has small mistakes that are logged, not refused.",
      goal: "Still runs.",
      author: "tester",
      bounds: { minX: -5, minZ: -5, maxX: 5, maxZ: 5 },
      backgroundSound: "missing-bg-sound",
      light: {
        surroundings: { color: "#5f7f9f", strength: 0.5 },
        main: {
          direction: { x: 1, y: -2, z: -1 },
          color: "#ffffff",
          strength: 1,
        },
      },
      floor: { type: "unknown-floor", tiles: [] },
      definitions: {
        door: {
          name: "Door",
          parts: {
            leaf: {
              position: { x: 0, y: 0, z: 0 },
              rotation: 0,
              model: "missing-door-model",
              shapes: [],
              blocks: true,
              blocksView: true,
              walkable: false,
              routesLeadThrough: true,
              floorType: null,
              light: null,
            },
          },
          builtIn: {},
          properties: {
            opener: { type: "reference", default: null },
          },
          actions: {},
          code: ['on(MISSION_STARTED, () => log("still runs"));'],
        },
      },
      objects: [
        {
          id: "android-1",
          definition: "android",
          position: { x: 0, y: 0, z: 0 },
        },
        {
          id: "door-1",
          definition: "door",
          position: { x: 1, y: 0, z: 0 },
          properties: { opener: "deleted-button", extraProp: 123 },
        },
      ],
    }),
    { knownAssets: new Set(["android"]) },
  );
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;

  const runner = createMissionRunner({ wasm: quickjsWasm });
  activeRunners.push(runner);
  await runner.start(parsed.mission, { seed: 7, initialLog: parsed.warnings });
  runner.step(IDLE);

  expect(runner.running).toBe(true);
  const warningTexts = runner.log
    .filter((entry) => entry.kind === "warning")
    .map((entry) => entry.text);
  expect(warningTexts.some((t) => t.includes("missing-bg-sound"))).toBe(true);
  expect(warningTexts.some((t) => t.includes("unknown-floor"))).toBe(true);
  expect(warningTexts.some((t) => t.includes("missing-door-model"))).toBe(true);
  expect(warningTexts.some((t) => t.includes("deleted-button"))).toBe(true);
  expect(warningTexts.some((t) => t.includes("extraProp"))).toBe(true);
  expect(
    runner.log.some(
      (entry) => entry.kind === "code" && entry.text === "still runs",
    ),
  ).toBe(true);
});

test("send delivers Object Events with values in the next Simulation Step, in sent order, to receivers in Mission file order, and logs receivers or nobody listened", async () => {
  const mission = makeMission({
    definitions: {
      listener: doorDefinition([
        'on("first", ({ sender, label }) => {',
        '  log("got", "first", sender.id, label, sender === self);',
        "});",
        'on("second", ({ sender, count }) => {',
        '  log("got", "second", sender.id, count);',
        "});",
        'self.on("first", ({ sender }) => {',
        '  log("self-only", sender.id);',
        "});",
      ]),
      broadcaster: doorDefinition([
        "on(MISSION_STARTED, () => {",
        '  send("first", { label: "alpha", sender: "spoofed" });',
        '  send("second", { count: 2 });',
        '  send("unheard");',
        '  log("sent-all");',
        "});",
        'on("first", ({ sender, label }) => {',
        '  log("own-on", sender.id, label, sender === self);',
        "});",
        'self.on("first", ({ sender }) => {',
        '  log("own-self-on", sender.id, sender === self);',
        "});",
      ]),
    },
    extraObjects: [
      { id: "rx-a", definition: "listener", position: { x: 0, y: 0, z: 0 } },
      { id: "tx-1", definition: "broadcaster", position: { x: 1, y: 0, z: 0 } },
      { id: "rx-b", definition: "listener", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);

  // Step 1 delivers MISSION_STARTED; events sent during step 1 must NOT take effect until step 2.
  const step1 = runner.step(IDLE);
  expect(
    step1.log.filter((e) => e.kind === "code").map((e) => [e.object, e.text]),
  ).toEqual([["tx-1", "sent-all"]]);

  // Step 2 delivers "first", then "second", then "unheard", each to receivers in Mission file order.
  const step2 = runner.step(IDLE);
  expect(
    step2.log.filter((e) => e.kind === "code").map((e) => [e.object, e.text]),
  ).toEqual([
    ["rx-a", "got first tx-1 alpha false"],
    ["tx-1", "own-on tx-1 alpha true"],
    ["tx-1", "own-self-on tx-1 true"],
    ["rx-b", "got first tx-1 alpha false"],
    ["rx-a", "got second tx-1 2"],
    ["rx-b", "got second tx-1 2"],
  ]);

  expect(
    step2.log.filter((e) => e.kind === "event").map((e) => [e.object, e.text]),
  ).toEqual([
    ["tx-1", 'Object Event "first" -> rx-a, tx-1, rx-b'],
    ["tx-1", 'Object Event "second" -> rx-a, rx-b'],
    ["tx-1", 'Object Event "unheard" -> nobody listened'],
  ]);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("sending any predefined or reserved Object Event name from Object Code is a mistake and never delivers the event", async () => {
  const reservedNames = [
    "mission started",
    "action performed",
    "action refused",
    "accepted",
    "picked up",
    "put down",
    "android glimpsed",
    "android noticed",
    "android lost",
    "noise heard",
    "area entered",
    "area left",
    "movement blocked",
  ];

  const mission = makeMission({
    definitions: {
      constantsCheck: doorDefinition([
        "on(MISSION_STARTED, () => {",
        "  log(MISSION_STARTED, ACTION_PERFORMED, ACTION_REFUSED);",
        "});",
      ]),
      spoofers: doorDefinition([
        "on(MISSION_STARTED, () => {",
        "  send(ACTION_PERFORMED, { fake: true });",
        "});",
        ...reservedNames.map(
          (name) =>
            `on(MISSION_STARTED, () => { send(${JSON.stringify(name)}); });`,
        ),
      ]),
      watcher: doorDefinition(
        reservedNames
          .filter((n) => n !== "mission started")
          .map(
            (name) =>
              `on(${JSON.stringify(name)}, () => log("bad", ${JSON.stringify(name)}));`,
          ),
      ),
    },
    extraObjects: [
      {
        id: "const-1",
        definition: "constantsCheck",
        position: { x: 0, y: 0, z: 0 },
      },
      { id: "spoof-1", definition: "spoofers", position: { x: 1, y: 0, z: 0 } },
      { id: "watch-1", definition: "watcher", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  advance(runner, 3, IDLE);

  expect(
    runner.log
      .filter((e) => e.kind === "code" && e.object === "const-1")
      .map((e) => e.text),
  ).toEqual(["mission started action performed action refused"]);

  expect(
    runner.log.filter((e) => e.kind === "code" && e.object === "watch-1"),
  ).toEqual([]);

  const spoofErrors = runner.log.filter(
    (e) => e.kind === "error" && e.object === "spoof-1",
  );
  // 1 for ACTION_PERFORMED constant + 13 for all reservedNames.
  expect(spoofErrors).toHaveLength(1 + reservedNames.length);
  expect(spoofErrors.every((e) => e.line !== undefined)).toBe(true);
});

function actionDecl(
  available = true,
  values: Record<string, unknown> = {},
): Record<string, unknown> {
  return { label: "Action", player: false, available, values };
}

test("objects call actions on each other in order, toggle availability, and react to ACTION_PERFORMED", async () => {
  const mission = makeMission({
    definitions: {
      button: {
        ...doorDefinition([
          'action("press", ({ caller }) => {',
          '  log("pressed-by", caller.id);',
          '  send("pressed", { from: "wall" });',
          "});",
        ]),
        actions: { press: actionDecl(true) },
      },
      door: {
        ...doorDefinition(
          [
            "on(MISSION_STARTED, () => {",
            '  send("door-ready");',
            "});",
            'on("pressed", () => {',
            '  if (self.isAvailable("open")) self.call("open", { speed: 2 });',
            "});",
            'action("open", ({ caller, speed, mode }) => {',
            '  log("open-called", caller.id, caller === self, speed, mode);',
            "  behave(async () => {",
            "    await self.parts.leaf.moveTo({ x: 2 }, 0.25);",
            '    send("opened");',
            "  });",
            "});",
            'action("lock", () => {',
            '  self.setAvailable("open", false);',
            "});",
          ],
          { x: 0, y: 0, z: 0 },
        ),
        actions: {
          open: actionDecl(true, {
            speed: { type: "number", default: 1 },
            mode: { type: "text", default: "normal" },
          }),
          lock: actionDecl(true),
        },
      },
      controller: doorDefinition([
        'on("door-ready", ({ sender }) => {',
        '  log("avail-before", sender.isAvailable("open"), sender.isAvailable("unknown"));',
        '  sender.call("open", { speed: 3 });',
        '  send("after-open-call");',
        '  sender.call("lock");',
        "  try {",
        '    sender.setAvailable("open", false);',
        '    log("mutated-other-should-fail");',
        "  } catch {",
        '    log("blocked-other-setAvailable");',
        "  }",
        "});",
        "on(ACTION_PERFORMED, ({ sender, caller, action, values }) => {",
        '  log("perf", sender.id, caller.id, caller === self, action, values.speed ?? "");',
        "});",
        'on("after-open-call", () => log("order-marker"));',
      ]),
    },
    extraObjects: [
      { id: "btn-1", definition: "button", position: { x: 0, y: 0, z: 0 } },
      { id: "door-1", definition: "door", position: { x: 2, y: 0, z: 0 } },
      {
        id: "ctrl-1",
        definition: "controller",
        position: { x: 4, y: 0, z: 0 },
      },
    ],
  });

  const runner = await startRunner(mission);

  // Step 1: MISSION_STARTED -> door-1 sends "door-ready".
  runner.step(IDLE);
  // Step 2: ctrl-1 receives "door-ready", queues call("open"), send("after-open-call"), call("lock").
  // None of those take effect yet in step 2.
  const step2 = runner.step(IDLE);
  expect(
    step2.log.filter((e) => e.kind === "code").map((e) => [e.object, e.text]),
  ).toEqual([
    ["ctrl-1", "avail-before true false"],
    ["ctrl-1", "blocked-other-setAvailable"],
  ]);
  expect(
    runner.state.objects.find((o) => o.id === "door-1")!.available["open"],
  ).toBe(true);

  // Step 3: executes in exact sent order: open -> "after-open-call" -> lock.
  const step3 = runner.step(IDLE);
  expect(
    step3.log.filter((e) => e.kind === "code").map((e) => [e.object, e.text]),
  ).toEqual([
    ["door-1", "open-called ctrl-1 false 3 normal"],
    ["ctrl-1", "order-marker"],
  ]);
  expect(
    step3.log.filter((e) => e.kind === "action").map((e) => [e.object, e.text]),
  ).toEqual([
    ["door-1", 'Object Action "open" on "door-1" by "ctrl-1"'],
    ["door-1", 'Object Action "lock" on "door-1" by "ctrl-1"'],
  ]);
  expect(
    runner.state.objects.find((o) => o.id === "door-1")!.available["open"],
  ).toBe(false);

  // Step 4: ACTION_PERFORMED events for open and lock arrive at ctrl-1.
  const step4 = runner.step(IDLE);
  expect(
    step4.log.filter((e) => e.kind === "code").map((e) => [e.object, e.text]),
  ).toEqual([
    ["ctrl-1", "perf door-1 ctrl-1 true open 3"],
    ["ctrl-1", "perf door-1 ctrl-1 true lock "],
  ]);

  // Leaf finishes moving to x = 2 over 15 steps (started in step 3 -> done at step 17).
  advance(runner, 15, IDLE);
  expect(
    runner.state.objects.find((o) => o.id === "door-1")!.parts["leaf"]!.position
      .x,
  ).toBe(2);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("undeclared, unavailable, refused-by-code, failing, and switched-off actions are refused with a reason, while declared actions without code are performed", async () => {
  const mission = makeMission({
    definitions: {
      target: {
        ...doorDefinition([
          'action("syncRefuse", () => {',
          '  refuse("Door is bolted");',
          '  log("should-not-run-after-refuse");',
          "});",
          'action("asyncRefuse", async () => {',
          "  await Promise.resolve();",
          '  refuse("Denied after check");',
          '  log("should-not-run-after-async-refuse");',
          "});",
          'action("throws", () => {',
          '  throw new Error("Jammed motor");',
          "});",
          "on(MISSION_STARTED, () => {",
          '  send("ready");',
          "});",
        ]),
        actions: {
          syncRefuse: actionDecl(true),
          asyncRefuse: actionDecl(true),
          throws: actionDecl(true),
          locked: actionDecl(false),
          noCode: actionDecl(true),
        },
      },
      silentSwitch: {
        ...doorDefinition([]),
        actions: {
          toggle: actionDecl(true),
        },
      },
      brokenObj: {
        ...doorDefinition([
          "on(MISSION_STARTED, () => { while (true) {} });",
          'action("ping", () => {});',
        ]),
        actions: {
          ping: actionDecl(true),
        },
      },
      caller: doorDefinition([
        'on("ready", ({ sender }) => {',
        '  sender.call("undeclared");',
        '  sender.call("locked");',
        '  sender.call("syncRefuse");',
        '  sender.call("asyncRefuse");',
        '  sender.call("throws");',
        '  sender.call("noCode", { level: 7 });',
        "});",
        "on(ACTION_PERFORMED, ({ sender, action, values }) => {",
        '  log("performed", sender.id, action, values.level ?? "");',
        "});",
        "on(ACTION_REFUSED, ({ sender, action, reason }) => {",
        '  log("refused", sender.id, action, reason);',
        "});",
      ]),
    },
    extraObjects: [
      { id: "tgt-1", definition: "target", position: { x: 0, y: 0, z: 0 } },
      {
        id: "sw-1",
        definition: "silentSwitch",
        position: { x: 1, y: 0, z: 0 },
      },
      {
        id: "brk-1",
        definition: "brokenObj",
        position: { x: 2, y: 0, z: 0 },
      },
      { id: "clr-1", definition: "caller", position: { x: 3, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);

  // Step 1: MISSION_STARTED -> tgt-1 sends "ready"; brk-1 loops and is switched off.
  runner.step(IDLE);
  expect(runner.state.disabledObjects).toEqual(["brk-1"]);

  // Step 2: clr-1 calls all actions on tgt-1; also pass external calls to silentSwitch and brokenObj.
  runner.step({
    ...IDLE,
    actionCalls: [
      { caller: "android-1", target: "sw-1", action: "toggle" },
      { caller: "android-1", target: "brk-1", action: "ping" },
    ],
  });

  // Steps 3..4: queued calls execute and ACTION_PERFORMED / ACTION_REFUSED arrive.
  advance(runner, 3, IDLE);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e): readonly [string | undefined, string] => [e.object, e.text]);

  expect(codeLogs).toContainEqual(["clr-1", "performed sw-1 toggle "]);
  expect(codeLogs).toContainEqual(["clr-1", "performed tgt-1 noCode 7"]);
  expect(codeLogs).toContainEqual([
    "clr-1",
    "refused tgt-1 syncRefuse Door is bolted",
  ]);
  expect(codeLogs).toContainEqual([
    "clr-1",
    "refused tgt-1 asyncRefuse Denied after check",
  ]);
  expect(
    codeLogs.some(([, t]) => t.startsWith("refused tgt-1 undeclared ")),
  ).toBe(true);
  expect(codeLogs.some(([, t]) => t.startsWith("refused tgt-1 locked "))).toBe(
    true,
  );
  expect(codeLogs.some(([, t]) => t.startsWith("refused tgt-1 throws "))).toBe(
    true,
  );
  expect(codeLogs.some(([, t]) => t.startsWith("refused brk-1 ping "))).toBe(
    true,
  );
  // Code after refuse() must not have executed.
  expect(codeLogs.some(([, t]) => t.includes("should-not-run"))).toBe(false);

  // Refusals are logged as kind "refusal" with reason.
  const refusals = runner.log.filter((e) => e.kind === "refusal");
  expect(refusals).toHaveLength(6);
  expect(refusals.some((e) => e.text.includes("Door is bolted"))).toBe(true);
  expect(refusals.some((e) => e.text.includes("Denied after check"))).toBe(
    true,
  );

  // Refuse itself does not produce an error log; only brk-1's interrupt and tgt-1's throw do.
  const errors = runner.log.filter((e) => e.kind === "error");
  expect(errors.map((e) => e.object)).toEqual(["brk-1", "tgt-1"]);
});

test("ACTION_PERFORMED is sent once an action handler ends or waits for the first time, not after waiting finishes", async () => {
  const mission = makeMission({
    definitions: {
      slowDoor: {
        ...doorDefinition(
          [
            'action("open", async () => {',
            '  log("open-start");',
            "  await self.parts.leaf.moveTo({ x: 2 }, 0.5);",
            '  log("open-finished");',
            '  refuse("too late");',
            "});",
            "on(ACTION_PERFORMED, ({ action }) => {",
            '  log("saw-performed", action);',
            "});",
            "on(ACTION_REFUSED, ({ action, reason }) => {",
            '  log("saw-refused", action, reason);',
            "});",
          ],
          { x: 0, y: 0, z: 0 },
        ),
        actions: { open: actionDecl(true) },
      },
    },
    extraObjects: [
      { id: "door-1", definition: "slowDoor", position: { x: 0, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);

  // Step 1: external call triggers open -> runs open-start and suspends on 30-step moveTo.
  const step1 = runner.step({
    ...IDLE,
    actionCalls: [{ caller: "android-1", target: "door-1", action: "open" }],
  });
  expect(step1.log.filter((e) => e.kind === "code").map((e) => e.text)).toEqual(
    ["open-start"],
  );

  // Step 2: ACTION_PERFORMED is already delivered, while the door is still moving!
  const step2 = runner.step(IDLE);
  expect(step2.log.filter((e) => e.kind === "code").map((e) => e.text)).toEqual(
    ["saw-performed open"],
  );
  expect(
    runner.state.objects.find((o) => o.id === "door-1")!.parts["leaf"]!.position
      .x,
  ).toBeLessThan(0.5);

  // Step 31: movement finished in step 30 -> handler resumes, logs open-finished, and late refuse() is an error (NOT ACTION_REFUSED).
  advance(runner, 30, IDLE);
  expect(
    runner.state.objects.find((o) => o.id === "door-1")!.parts["leaf"]!.position
      .x,
  ).toBe(2);
  expect(
    runner.log.filter((e) => e.kind === "code").map((e) => e.text),
  ).toEqual(["open-start", "saw-performed open", "open-finished"]);
  expect(runner.log.filter((e) => e.kind === "refusal")).toEqual([]);
  expect(runner.log.filter((e) => e.kind === "error")).toMatchObject([
    { object: "door-1", line: 5 },
  ]);
});

test("beyond 100 events and action calls from one object in one step, the rest is dropped and logged once, and resets on the next step", async () => {
  const mission = makeMission({
    definitions: {
      spammer: {
        ...doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  for (let i = 0; i < 60; i++) send("tick", { i });',
          '  for (let i = 0; i < 60; i++) self.call("noop");',
          "});",
          'on("again", () => {',
          '  send("after-reset");',
          "});",
        ]),
        actions: { noop: actionDecl(true) },
      },
      neighbor: doorDefinition([
        "let ticks = 0;",
        "let performed = 0;",
        "on(MISSION_STARTED, () => {",
        '  send("neighbor-ok");',
        '  send("again");',
        "});",
        'on("tick", () => { ticks += 1; });',
        "on(ACTION_PERFORMED, ({ action }) => {",
        '  if (action === "noop") performed += 1;',
        "});",
        'on("after-reset", () => {',
        '  log("summary", ticks, performed);',
        "});",
        'on("neighbor-ok", () => log("neighbor-delivered"));',
      ]),
    },
    extraObjects: [
      { id: "spam-1", definition: "spammer", position: { x: 0, y: 0, z: 0 } },
      { id: "nbr-1", definition: "neighbor", position: { x: 1, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);

  // Step 1: spam-1 sends 60 events + 60 calls (120 total -> 100 kept: 60 events + 40 calls; 20 dropped, logged once).
  const step1 = runner.step(IDLE);
  const warnings = step1.log.filter(
    (e) => e.kind === "warning" && e.object === "spam-1",
  );
  expect(warnings).toHaveLength(1);
  expect(warnings[0]!.text).toContain("100");
  expect(runner.state.disabledObjects).toEqual([]);

  // Step 2: 60 ticks + 40 noops + neighbor-ok + again execute; spam-1 sends "after-reset" (budget reset!).
  // Step 3: 40 ACTION_PERFORMED + "after-reset" execute.
  advance(runner, 2, IDLE);

  expect(
    runner.log.filter((e) => e.kind === "code").map((e) => [e.object, e.text]),
  ).toEqual([
    ["nbr-1", "neighbor-delivered"],
    ["nbr-1", "summary 60 40"],
  ]);
});

test("objects that trigger each other forever do not freeze the game", async () => {
  const mission = makeMission({
    definitions: {
      pinger: doorDefinition([
        "on(MISSION_STARTED, () => {",
        '  send("ping");',
        "});",
        'on("pong", () => {',
        '  for (let i = 0; i < 5; i++) send("ping");',
        "});",
      ]),
      ponger: doorDefinition([
        'on("ping", () => {',
        '  for (let i = 0; i < 5; i++) send("pong");',
        "});",
      ]),
    },
    extraObjects: [
      { id: "a", definition: "pinger", position: { x: 0, y: 0, z: 0 } },
      { id: "b", definition: "ponger", position: { x: 1, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  advance(runner, 20, IDLE);

  expect(runner.state.step).toBe(20);
  expect(runner.state.disabledObjects).toEqual([]);
  // Fan-out is capped at 100 per step, so the queue never explodes.
  expect(runner.state.queue.length).toBeLessThanOrEqual(100);
  expect(
    runner.log.some((e) => e.kind === "warning" && e.text.includes("100")),
  ).toBe(true);
});

test("a scripted stand-in for an AI opens a door through the plain-data input for action calls", async () => {
  const mission = makeMission({
    definitions: {
      button: {
        ...doorDefinition([
          'action("press", () => {',
          '  send("pressed");',
          "});",
        ]),
        actions: {
          press: { label: "Press", player: true, available: true, values: {} },
        },
      },
      slidingDoor: {
        ...doorDefinition(
          [
            'on("pressed", () => {',
            '  self.call("open");',
            "});",
            'action("open", () => {',
            "  behave(async () => {",
            "    await self.parts.leaf.moveTo({ x: 2 }, 0.25);",
            '    send("opened");',
            "  });",
            "});",
          ],
          { x: 0, y: 0, z: 0 },
        ),
        actions: {
          open: actionDecl(true),
        },
      },
    },
    extraObjects: [
      { id: "button-1", definition: "button", position: { x: 1, y: 0, z: 0 } },
      {
        id: "door-1",
        definition: "slidingDoor",
        position: { x: 3, y: 0, z: 0 },
      },
    ],
  });

  const runner = await startRunner(mission);
  const doorLeafX = () =>
    runner.state.objects.find((o) => o.id === "door-1")!.parts["leaf"]!.position
      .x;

  // A scripted stand-in for an AI decides on step 2 to press the button via plain-data input.
  runner.step(IDLE);
  expect(doorLeafX()).toBe(0);

  const aiStep = runner.step({
    ...IDLE,
    actionCalls: [{ caller: "android-1", target: "button-1", action: "press" }],
  });
  expect(
    aiStep.log.some(
      (e) =>
        e.kind === "action" &&
        e.object === "button-1" &&
        e.text.includes("press") &&
        e.text.includes("android-1"),
    ),
  ).toBe(true);

  // Step 3: "pressed" reaches door-1 -> calls self.call("open").
  // Step 4..18: door-1 performs "open" -> leaf moves over 15 steps.
  // Step 19: movement resumes and sends "opened"; Step 20: "opened" is delivered.
  advance(runner, 18, IDLE);
  expect(doorLeafX()).toBe(2);
  expect(
    runner.log.some((e) => e.kind === "event" && e.text.includes('"opened"')),
  ).toBe(true);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("an action handler that hits the interrupt limit switches off its object and refuses the action", async () => {
  const mission = makeMission({
    definitions: {
      looper: {
        ...doorDefinition([
          'action("hang", () => {',
          "  while (true) {}",
          "});",
        ]),
        actions: { hang: actionDecl(true) },
      },
      observer: doorDefinition([
        "on(ACTION_REFUSED, ({ sender, action, reason }) => {",
        '  log("refused", sender.id, action, reason);',
        "});",
      ]),
    },
    extraObjects: [
      { id: "loop-1", definition: "looper", position: { x: 0, y: 0, z: 0 } },
      { id: "obs-1", definition: "observer", position: { x: 1, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  runner.step({
    ...IDLE,
    actionCalls: [{ caller: "android-1", target: "loop-1", action: "hang" }],
  });
  runner.step(IDLE);

  expect(runner.state.disabledObjects).toEqual(["loop-1"]);
  expect(
    runner.log.filter((e) => e.kind === "code").map((e) => e.text),
  ).toEqual(["refused loop-1 hang InternalError: interrupted"]);
  expect(runner.log.filter((e) => e.kind === "refusal")).toHaveLength(1);
});

test("async action handlers can refuse before waiting without spurious errors, and cannot refuse via microtask after waiting", async () => {
  const mission = makeMission({
    definitions: {
      gate: {
        ...doorDefinition([
          'action("earlyRefuse", async ({ code }) => {',
          '  if (code !== 99) refuse("Wrong code");',
          "  await wait(0.5);",
          '  log("should-not-open");',
          "});",
          'action("microtaskAfterWait", async () => {',
          '  Promise.resolve().then(() => refuse("late-microtask"));',
          "  await wait(0.1);",
          "});",
        ]),
        actions: {
          earlyRefuse: actionDecl(true, {
            code: { type: "number", default: 0 },
            label: { type: "text", default: "main" },
          }),
          microtaskAfterWait: actionDecl(true),
        },
      },
      observer: doorDefinition([
        "on(ACTION_PERFORMED, ({ sender, caller, action }) => {",
        '  log("perf", sender.id, caller.id, action);',
        "});",
        "on(ACTION_REFUSED, ({ sender, caller, action, values, reason }) => {",
        '  log("refused", sender.id, caller.id, action, values.code, values.label, reason);',
        "});",
      ]),
    },
    extraObjects: [
      { id: "gate-1", definition: "gate", position: { x: 0, y: 0, z: 0 } },
      { id: "obs-1", definition: "observer", position: { x: 1, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);

  // External action call with values + explicit undefined preserves declared default ("main").
  runner.step({
    ...IDLE,
    actionCalls: [
      {
        caller: "android-1",
        target: "gate-1",
        action: "earlyRefuse",
        values: { code: 7, label: undefined },
      },
    ],
  });
  runner.step(IDLE);

  expect(
    runner.log.filter((e) => e.kind === "code").map((e) => e.text),
  ).toEqual(["refused gate-1 android-1 earlyRefuse 7 main Wrong code"]);
  // Early refuse in an async handler must NOT log any error!
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);

  // Now call microtaskAfterWait: once wait() starts, the action is performed and a queued microtask
  // calling refuse() is logged as a TypeError instead of refusing the action.
  runner.step({
    ...IDLE,
    actionCalls: [
      { caller: "android-1", target: "gate-1", action: "microtaskAfterWait" },
    ],
  });
  runner.step(IDLE);

  expect(
    runner.log
      .filter((e) => e.kind === "code" && e.text.startsWith("perf "))
      .map((e) => e.text),
  ).toEqual(["perf gate-1 android-1 microtaskAfterWait"]);
  const errors = runner.log.filter((e) => e.kind === "error");
  expect(errors).toHaveLength(1);
  expect(errors[0]!.text).toContain("TypeError");
});

test("self.setAvailable re-enables actions, logs a mistake for undeclared actions, and calls to missing targets are refused with caller and values", async () => {
  const mission = makeMission({
    definitions: {
      panel: {
        ...doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  self.setAvailable("activate", true);',
          '  log("now-avail", self.isAvailable("activate"));',
          '  self.setAvailable("nonexistent", true);',
          "});",
          'action("activate", ({ caller, level }) => {',
          '  log("activated", caller.id, level);',
          "});",
          "on(ACTION_REFUSED, ({ sender, caller, action, values, reason }) => {",
          '  log("missing-refused", sender.id, caller.id, action, values.code, reason);',
          "});",
        ]),
        actions: {
          activate: actionDecl(false, {
            level: { type: "number", default: 5 },
          }),
        },
      },
    },
    extraObjects: [
      { id: "panel-1", definition: "panel", position: { x: 0, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  // Step 1: MISSION_STARTED enables "activate", then fails on undeclared "nonexistent".
  runner.step(IDLE);
  expect(
    runner.state.objects.find((o) => o.id === "panel-1")!.available["activate"],
  ).toBe(true);
  expect(runner.log.filter((e) => e.kind === "error")).toMatchObject([
    { object: "panel-1", line: 4 },
  ]);

  // Step 2: external action calls pass values to the re-enabled action and to a non-existent target.
  runner.step({
    ...IDLE,
    actionCalls: [
      {
        caller: "android-1",
        target: "panel-1",
        action: "activate",
        values: { level: 9 },
      },
      {
        caller: "android-1",
        target: "ghost-99",
        action: "open",
        values: { code: 42 },
      },
    ],
  });
  runner.step(IDLE);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e) => e.text);
  expect(codeLogs).toContain("now-avail true");
  expect(codeLogs).toContain("activated android-1 9");
  expect(
    codeLogs.some((t) =>
      t.startsWith("missing-refused ghost-99 android-1 open 42 "),
    ),
  ).toBe(true);
});

test("own Properties of all types expose defaults and instance overrides, resolve references to objects, and make two instances behave differently", async () => {
  const mission = makeMission({
    definitions: {
      button: {
        ...doorDefinition(['action("press", () => { send("pressed"); });']),
        actions: { press: actionDecl(true) },
      },
      customDoor: {
        ...doorDefinition(
          [
            "on(MISSION_STARTED, () => {",
            '  log("props", self.id, self.distance, self.label, self.autoClose, self.mode, self.tint, self.chime, self.opener ? self.opener.id : "none", self.linked.map((o) => o.id).join(","));',
            "  let blocked = 0;",
            "  try { self.distance = 99; } catch { blocked += 1; }",
            "  try { self.linked.push(self); } catch { blocked += 1; }",
            '  log("frozen", self.id, blocked);',
            "});",
            'on("pressed", ({ sender }) => {',
            "  if (sender === self.opener) {",
            "    behave(async () => {",
            "      await self.parts.leaf.moveTo({ x: self.distance }, 0.25);",
            '      log("opened-by", self.id, sender.id, self.linked.includes(sender));',
            "    });",
            "  }",
            "});",
          ],
          { x: 0, y: 0, z: 0 },
        ),
        properties: {
          distance: { type: "number", default: 2 },
          label: { type: "text", default: "Default door" },
          autoClose: { type: "yes/no", default: true },
          mode: {
            type: "choice",
            options: ["normal", "secure"],
            default: "normal",
          },
          tint: { type: "color", default: "#ffffff" },
          chime: { type: "asset", default: null },
          opener: { type: "reference", default: null },
          linked: { type: "references", default: [] },
        },
      },
    },
    extraObjects: [
      // door-a appears BEFORE btn-1 to prove forward references resolve properly.
      {
        id: "door-a",
        definition: "customDoor",
        position: { x: 0, y: 0, z: 0 },
        properties: {
          opener: "btn-1",
          linked: ["btn-1", "", "missing-id", "btn-2"],
        },
      },
      {
        id: "door-b",
        definition: "customDoor",
        position: { x: 4, y: 0, z: 0 },
        properties: {
          distance: 5,
          label: "Vault",
          autoClose: false,
          mode: "secure",
          tint: "#ff0000",
          chime: "landing",
          opener: "btn-2",
          linked: ["missing-only", ""],
        },
      },
      {
        id: "door-broken",
        definition: "customDoor",
        position: { x: 8, y: 0, z: 0 },
        properties: {
          opener: "no-such-button",
        },
      },
      { id: "btn-1", definition: "button", position: { x: 1, y: 0, z: 0 } },
      { id: "btn-2", definition: "button", position: { x: 5, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  // Step 1: MISSION_STARTED logs all property values.
  runner.step(IDLE);

  const codeLogs = () =>
    runner.log.filter((e) => e.kind === "code").map((e) => e.text);

  expect(codeLogs()).toContain(
    "props door-a 2 Default door true normal #ffffff null btn-1 btn-1,btn-2",
  );
  expect(codeLogs()).toContain(
    "props door-b 5 Vault false secure #ff0000 landing btn-2 ",
  );
  expect(codeLogs()).toContain(
    "props door-broken 2 Default door true normal #ffffff null none ",
  );
  expect(codeLogs()).toContain("frozen door-a 2");

  // Step 2: press btn-1 only -> only door-a opens (to x=2); door-b and door-broken stay closed.
  runner.step({
    ...IDLE,
    actionCalls: [{ caller: "android-1", target: "btn-1", action: "press" }],
  });
  advance(runner, 20, IDLE);

  expect(
    runner.state.objects.find((o) => o.id === "door-a")!.parts["leaf"]!.position
      .x,
  ).toBe(2);
  expect(
    runner.state.objects.find((o) => o.id === "door-b")!.parts["leaf"]!.position
      .x,
  ).toBe(0);
  expect(
    runner.state.objects.find((o) => o.id === "door-broken")!.parts["leaf"]!
      .position.x,
  ).toBe(0);
  expect(codeLogs()).toContain("opened-by door-a btn-1 true");

  // Now press btn-2 -> door-b opens to its overridden distance of 5.
  runner.step({
    ...IDLE,
    actionCalls: [{ caller: "android-1", target: "btn-2", action: "press" }],
  });
  advance(runner, 20, IDLE);

  expect(
    runner.state.objects.find((o) => o.id === "door-b")!.parts["leaf"]!.position
      .x,
  ).toBe(5);
  expect(codeLogs()).toContain("opened-by door-b btn-2 false");
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("Object Code looks around with id, name, tags, position, rotation, visible, parts, distanceTo, hasTag, and find, and cannot mutate read-only fields", async () => {
  const mission = makeMission({
    androidPosition: { x: 0, y: 0, z: 0 },
    androidRotation: 0,
    definitions: {
      scanner: {
        ...doorDefinition(
          [
            "on(MISSION_STARTED, async () => {",
            '  log("self-info", self.id, self.name, self.tags.join(","), self.position.x, self.position.y, self.position.z, self.rotation, self.visible);',
            '  log("self-part", self.parts.leaf.position.x, self.parts.leaf.position.y, self.parts.leaf.position.z, self.parts.leaf.rotation);',
            '  log("self-tags", self.hasTag("sensor"), self.hasTag("missing"));',
            '  const beacons = find("beacon");',
            '  log("found", beacons.map((b) => b.id).join(","), beacons[0] === self.target, beacons[0].name, beacons[0].code);',
            '  log("dist-beacon", self.distanceTo(beacons[0]).toFixed(2), self.distanceTo(self));',
            '  log("dist-android-0", self.distanceTo(self.player).toFixed(2), self.player.position.x.toFixed(2), self.player.rotation);',
            "  let blocked = 0;",
            "  const attempts = [",
            '    () => { self.id = "hack"; },',
            '    () => { self.name = "hack"; },',
            "    () => { self.tags = []; },",
            '    () => { self.tags.push("hack"); },',
            "    () => { self.position = { x: 9, y: 0, z: 0 }; },",
            "    () => { self.position.x = 9; },",
            "    () => { self.rotation = 180; },",
            "    () => { self.parts = {}; },",
            "    () => { self.parts.leaf.position.x = 9; },",
            "    () => { self.parts.leaf.rotation = 45; },",
            "    () => { self.distanceTo(null); },",
            "    () => { self.hasTag(123); },",
            "    () => { find(123); },",
            "  ];",
            "  for (const fn of attempts) {",
            "    try { fn(); } catch { blocked += 1; }",
            "  }",
            '  log("blocked", blocked, attempts.length);',
            "  await wait(1);",
            '  log("dist-android-1", self.distanceTo(self.player).toFixed(2), self.player.position.x.toFixed(2), self.player.rotation);',
            "});",
          ],
          { x: 1, y: 2, z: 3 },
        ),
        properties: {
          target: { type: "reference", default: null },
          player: { type: "reference", default: null },
        },
      },
      beacon: {
        ...doorDefinition([]),
        properties: {
          code: { type: "text", default: "alpha" },
        },
      },
    },
    extraObjects: [
      {
        id: "scan-1",
        definition: "scanner",
        name: "North scanner",
        tags: ["sensor", "east"],
        position: { x: 3, y: 0, z: 4 },
        rotation: 45,
        visible: false,
        properties: { target: "beacon-1", player: "android-1" },
      },
      {
        id: "beacon-1",
        definition: "beacon",
        name: "First beacon",
        tags: ["beacon"],
        position: { x: 6, y: 4, z: 4 },
        properties: { code: "bravo" },
      },
      {
        id: "beacon-2",
        definition: "beacon",
        tags: ["beacon"],
        position: { x: 0, y: 0, z: 0 },
      },
    ],
  });

  const runner = await startRunner(mission);
  // Step 1: MISSION_STARTED runs while android is at (0,0,0), then android walks right for 60 steps.
  advance(runner, 62, RIGHT);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e) => e.text);

  expect(codeLogs).toContain(
    "self-info scan-1 North scanner sensor,east 3 0 4 45 false",
  );
  expect(codeLogs).toContain("self-part 1 2 3 0");
  expect(codeLogs).toContain("self-tags true false");
  expect(codeLogs).toContain("found beacon-1,beacon-2 true First beacon bravo");
  // Distance from (3,0,4) to (6,4,4) is sqrt(3^2 + 4^2 + 0^2) = 5.00
  expect(codeLogs).toContain("dist-beacon 5.00 0");
  // At step 1 (before step 1's android phase), android is at (0,0,0), distance = sqrt(3^2+4^2) = 5.00
  expect(codeLogs).toContain("dist-android-0 5.00 0.00 0");
  expect(codeLogs).toContain("blocked 13 13");
  // After 61 steps of walking right (61 * 2/60 = 2.0333...): android x ≈ 2.03, facing +X (rotation 90).
  // Wait: at step 61 wait(1) finishes (step 1..60 = 60 steps), resume runs on step 61 BEFORE step 61's android phase -> android walked 60 steps = x = 2.00!
  // Distance from (3,0,4) to (2,0,0) = sqrt(1^2 + 4^2) = sqrt(17) ≈ 4.12
  expect(codeLogs).toContain("dist-android-1 4.12 2.00 90");
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("an own Property with the same name as something in the interface is logged while loading and wins over the interface", async () => {
  const parsed = readTestMission({
    definitions: {
      shadowed: {
        ...doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  log("own", self.name, self.visible.id, self.hasTag, self.position);',
          "  let writeBlocked = false;",
          "  try { self.visible = false; } catch { writeBlocked = true; }",
          '  log("visible-write-blocked", writeBlocked);',
          "});",
        ]),
        properties: {
          name: { type: "text", default: "custom-name" },
          // Reference Property named "visible" must also discard the interface's visible setter.
          visible: { type: "reference", default: null },
          hasTag: { type: "number", default: 77 },
          position: { type: "text", default: "top-shelf" },
        },
      },
      observer: {
        ...doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  const found = find("target")[0];',
          '  log("obs", found.name, found.visible.id, found.hasTag, found.position, self.distanceTo(found));',
          "});",
        ]),
      },
    },
    extraObjects: [
      {
        id: "sh-1",
        definition: "shadowed",
        name: "Instance Name",
        tags: ["target"],
        position: { x: 3, y: 0, z: 4 },
        visible: true,
        properties: { visible: "obs-1" },
      },
      {
        id: "obs-1",
        definition: "observer",
        position: { x: 0, y: 0, z: 0 },
      },
    ],
  });

  expect(parsed.warnings).toHaveLength(4);
  for (const prop of ["name", "visible", "hasTag", "position"]) {
    expect(parsed.warnings).toContainEqual(
      expect.objectContaining({
        step: 0,
        kind: "warning",
        definition: "shadowed",
        text: expect.stringContaining(prop),
      }),
    );
  }

  const runner = createMissionRunner({ wasm: quickjsWasm });
  activeRunners.push(runner);
  await runner.start(parsed.mission, { seed: 1, initialLog: parsed.warnings });
  runner.step(IDLE);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e) => e.text);
  expect(codeLogs).toContain("own custom-name obs-1 77 top-shelf");
  expect(codeLogs).toContain("visible-write-blocked true");
  expect(codeLogs).toContain("obs custom-name obs-1 77 top-shelf 5");
  expect(runner.state.objects.find((o) => o.id === "sh-1")!.visible).toBe(true);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("turnTo goes straight from the current number to the new one, replaces previous movements on the same Part with false, and cancels on behave", async () => {
  const mission = makeMission({
    definitions: {
      turret: {
        name: "Turret",
        parts: {
          head: {
            position: { x: 0, y: 1, z: 0 },
            rotation: 350,
            model: "supply-crate",
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
          arm: {
            position: { x: 0, y: 0, z: 0 },
            rotation: 0,
            model: "supply-crate",
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
        },
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, async () => {",
          "  // Goes straight from 350 down to 10 (midpoint 180), NOT wrapping through 360/0.",
          "  const first = await self.parts.head.turnTo(10, 1);",
          '  log("first", first, self.parts.head.rotation);',
          "  // Turning from 10 to 370 goes straight up through 190, NOT staying at 10.",
          "  const second = self.parts.head.turnTo(370, 1);",
          "  await wait(0.5);",
          '  log("mid-second", self.parts.head.rotation);',
          "  // Replacing an active turnTo with a new turnTo resolves the old waiter with false.",
          "  const third = self.parts.head.turnTo(100, 0.5);",
          '  log("second-result", await second);',
          '  log("third-result", await third, self.parts.head.rotation);',
          "  // Replacing an active moveTo on the same Part with turnTo also resolves moveTo with false.",
          "  const moved = self.parts.arm.moveTo({ x: 10 }, 1);",
          "  await wait(0.25);",
          "  const turned = self.parts.arm.turnTo(-90, 0.25);",
          '  log("moved-replaced", await moved);',
          '  log("arm-turned", await turned, self.parts.arm.rotation);',
          "  behave(async () => {",
          "    await self.parts.head.turnTo(500, 2);",
          '    log("cancelled-turn-should-not-finish");',
          "  });",
          "  await wait(0.5);",
          "  behave(() => {",
          '    log("behave-replaced", self.parts.head.rotation);',
          "  });",
          "});",
        ],
      },
      neighbor: doorDefinition([
        "on(MISSION_STARTED, () => {",
        '  const t = find("turret")[0];',
        "  try {",
        "    t.parts.head.turnTo(0, 1);",
        '    log("other-turn-should-fail");',
        "  } catch {",
        '    log("blocked-other-turn");',
        "  }",
        "});",
      ]),
    },
    extraObjects: [
      {
        id: "turret-1",
        definition: "turret",
        tags: ["turret"],
        position: { x: 0, y: 0, z: 0 },
      },
      { id: "nbr-1", definition: "neighbor", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  const headRot = () =>
    runner.state.objects.find((o) => o.id === "turret-1")!.parts["head"]!
      .rotation;

  expect(headRot()).toBe(350);

  // Step 1 starts turnTo(10, 1) (60 steps); after 30 steps, halfway is 180 (not 0/360!).
  advance(runner, 30, IDLE);
  expect(headRot()).toBeCloseTo(180);
  // Plain saveable state includes the active turn.
  expect(JSON.parse(JSON.stringify(runner.state.movements))).toEqual(
    runner.state.movements,
  );

  // Step 60 finishes at 10.
  advance(runner, 30, IDLE);
  expect(headRot()).toBe(10);

  // Run the rest of the sequence (including behave replacing the 2-second turn after 0.5 s).
  advance(runner, 200, IDLE);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e) => e.text);
  expect(codeLogs).toContain("blocked-other-turn");
  expect(codeLogs).toContain("first true 10");
  expect(codeLogs).toContain("mid-second 190");
  expect(codeLogs).toContain("second-result false");
  expect(codeLogs).toContain("third-result true 100");
  expect(codeLogs).toContain("moved-replaced false");
  expect(codeLogs).toContain("arm-turned true -90");
  // After 0.5s of turning from 100 toward 500 over 2s, rotation reached 200 and stopped there.
  expect(codeLogs).toContain("behave-replaced 200");
  expect(codeLogs).not.toContain("cancelled-turn-should-not-finish");
  expect(headRot()).toBeCloseTo(200);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("self.visible toggles only the object's visibility, leaves Object Events and find working, and cannot be changed on other objects", async () => {
  const mission = makeMission({
    definitions: {
      cloak: {
        ...doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  log("start-vis", self.visible);',
          "  self.visible = false;",
          '  log("hidden-vis", self.visible);',
          '  send("check-hidden");',
          "});",
          'on("reveal", () => {',
          "  self.visible = true;",
          '  log("revealed-vis", self.visible);',
          "});",
        ]),
      },
      watcher: doorDefinition([
        'on("check-hidden", ({ sender }) => {',
        '  const found = find("cloaked");',
        '  log("seen", found.length, sender.visible);',
        "  let blocked = 0;",
        "  try { sender.visible = true; } catch { blocked += 1; }",
        '  try { self.visible = "yes"; } catch { blocked += 1; }',
        '  log("vis-blocked", blocked);',
        '  send("reveal");',
        "});",
      ]),
    },
    extraObjects: [
      {
        id: "cloak-1",
        definition: "cloak",
        tags: ["cloaked"],
        position: { x: 0, y: 0, z: 0 },
      },
      { id: "watch-1", definition: "watcher", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  const cloakVisible = () =>
    runner.state.objects.find((o) => o.id === "cloak-1")!.visible;

  expect(cloakVisible()).toBe(true);

  // Step 1: cloak-1 hides itself.
  runner.step(IDLE);
  expect(cloakVisible()).toBe(false);

  // Step 2: watch-1 still finds cloak-1, sees visible === false, cannot mutate sender.visible, sends "reveal".
  runner.step(IDLE);
  expect(cloakVisible()).toBe(false);

  // Step 3: cloak-1 still receives "reveal" while hidden and shows itself again.
  runner.step(IDLE);
  expect(cloakVisible()).toBe(true);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e) => e.text);
  expect(codeLogs).toEqual([
    "start-vis true",
    "hidden-vis false",
    "seen 1 false",
    "vis-blocked 2",
    "revealed-vis true",
  ]);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("self.remove removes the object, stops it from receiving Object Events or Object Actions, cancels its waits/movements, and lets its sent Object Events still arrive", async () => {
  const parsed = readTestMission({
    definitions: {
      ephemeral: {
        ...doorDefinition([
          "on(MISSION_STARTED, async () => {",
          "  self.parts.leaf.moveTo({ x: 5 }, 1);",
          "  await wait(0.1);",
          '  send("farewell", { note: "bye" });',
          "  self.remove();",
          '  send("after-remove");',
          "  await wait(0.1);",
          '  log("should-not-resume");',
          "});",
          'on("ping", () => {',
          '  log("removed-should-not-receive-ping");',
          "});",
          'action("poke", () => {',
          '  log("removed-should-not-run-action");',
          "});",
        ]),
        actions: { poke: actionDecl(true) },
      },
      observer: {
        ...doorDefinition([
          "on(MISSION_STARTED, () => {",
          "  try {",
          "    self.watched.remove();",
          '    log("other-remove-should-fail");',
          "  } catch {",
          '    log("blocked-other-remove");',
          "  }",
          "});",
          'on("farewell", ({ sender, note }) => {',
          '  const found = find("temp");',
          '  log("got-farewell", sender === self.watched, sender.id, sender.name, note, found.length, sender.isAvailable("poke"), self.distanceTo(sender));',
          '  send("ping");',
          '  sender.call("poke");',
          "});",
          'on("after-remove", () => {',
          '  log("should-not-get-after-remove");',
          "});",
          "on(ACTION_REFUSED, ({ sender, action }) => {",
          '  log("refused-removed", sender.id, action);',
          "});",
        ]),
        properties: {
          watched: { type: "reference", default: null },
        },
      },
    },
    // Place temp-1 BEFORE android-1 to verify android index updates cleanly after removal.
    objects: [
      {
        id: "temp-1",
        definition: "ephemeral",
        name: "Temp box",
        tags: ["temp"],
        position: { x: 3, y: 0, z: 4 },
      },
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
      },
      {
        id: "obs-1",
        definition: "observer",
        position: { x: 0, y: 0, z: 0 },
        properties: { watched: "temp-1" },
      },
    ],
  });

  const runner = await startRunner(parsed.mission);
  expect(runner.state.objects.map((o) => o.id)).toEqual([
    "temp-1",
    "android-1",
    "obs-1",
  ]);
  expect(runner.state.removedObjects).toEqual([]);

  // Step 1..6: wait(0.1) = 6 steps; step 7 resumes, sends "farewell", and removes temp-1.
  advance(runner, 7, IDLE);
  expect(runner.state.objects.map((o) => o.id)).toEqual(["android-1", "obs-1"]);
  expect(runner.state.removedObjects.map((o) => o.id)).toEqual(["temp-1"]);
  expect(JSON.parse(JSON.stringify(runner.state.removedObjects))).toEqual(
    runner.state.removedObjects,
  );
  expect(runner.state.disabledObjects).toEqual([]);
  expect(runner.state.movements).toEqual([]);
  expect(runner.state.waits).toEqual([]);

  // Advance further while moving the android right to verify android movement still works after removal.
  advance(runner, 60, RIGHT);
  expect(runner.state.android.position.x).toBeCloseTo(2);
  expect(
    runner.state.objects.find((o) => o.id === "android-1")!.position.x,
  ).toBeCloseTo(2);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e) => e.text);
  expect(codeLogs).toEqual([
    "blocked-other-remove",
    "got-farewell true temp-1 Temp box bye 0 false 5",
    "refused-removed temp-1 poke",
  ]);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("mission.time reports elapsed Simulation time in seconds, Date does not exist, and Math.random draws from the Simulation generator with a fresh logged seed each start", async () => {
  const mission = makeMission({
    definitions: {
      clock: doorDefinition([
        'log("init", mission.time, typeof Date);',
        "on(MISSION_STARTED, async () => {",
        '  log("step1", (mission.time * 60).toFixed(0), Math.random().toFixed(6));',
        "  let blocked = 0;",
        "  try { mission.time = 99; } catch { blocked += 1; }",
        "  try { mission.extra = 1; } catch { blocked += 1; }",
        '  try { Object.getOwnPropertyDescriptor(mission, "time").get.leaked = 1; } catch { blocked += 1; }',
        '  try { Object.getOwnPropertyDescriptor(self, "visible").set.leaked = 1; } catch { blocked += 1; }',
        '  try { Object.getOwnPropertyDescriptor(self.parts.leaf, "position").get.leaked = 1; } catch { blocked += 1; }',
        '  log("mission-frozen", blocked);',
        "  await wait(1);",
        '  log("after-1s", mission.time.toFixed(4));',
        "});",
      ]),
    },
    extraObjects: [
      { id: "clk-1", definition: "clock", position: { x: 0, y: 0, z: 0 } },
    ],
  });

  // Same explicit start value produces the exact same Math.random() output.
  const firstFixed = await startRunner(mission, 12345);
  const secondFixed = await startRunner(mission, 12345);
  advance(firstFixed, 62, IDLE);
  advance(secondFixed, 62, IDLE);

  const firstLogs = firstFixed.log
    .filter((e) => e.kind === "code")
    .map((e) => e.text);
  const secondLogs = secondFixed.log
    .filter((e) => e.kind === "code")
    .map((e) => e.text);

  expect(firstLogs).toEqual(secondLogs);
  expect(firstLogs[0]).toBe("init 0 undefined");
  expect(firstLogs[1]).toMatch(/^step1 1 0\.\d{6}$/);
  expect(firstLogs[2]).toBe("mission-frozen 5");
  // Step 1 started wait(1) (60 steps -> steps 1..60); resumes on step 61 -> 61 / 60 = 1.0167 s.
  expect(firstLogs[3]).toBe(`after-1s ${(61 / 60).toFixed(4)}`);
  expect(firstFixed.log.filter((e) => e.kind === "error")).toEqual([]);

  // Each start without an explicit seed gets a new start value, which is logged.
  const autoRunner = createMissionRunner({ wasm: quickjsWasm });
  activeRunners.push(autoRunner);
  await autoRunner.start(mission);
  const seedA = autoRunner.seed;
  expect(typeof seedA).toBe("number");
  expect(
    autoRunner.log.some(
      (e) => e.kind === "info" && e.text.includes(String(seedA)),
    ),
  ).toBe(true);

  await autoRunner.start(mission);
  const seedB = autoRunner.seed;
  expect(typeof seedB).toBe("number");
  expect(seedB).not.toBe(seedA);
  expect(
    autoRunner.log.some(
      (e) => e.kind === "info" && e.text.includes(String(seedB)),
    ),
  ).toBe(true);
});

test("a multi-line syntax error is logged while loading with object and exact line, its objects do nothing, and the rest of the Mission runs", async () => {
  const mission = makeMission({
    definitions: {
      brokenMultiLine: doorDefinition([
        "const a = 1;",
        "const b = 2;",
        "const c = ;",
        'on(MISSION_STARTED, () => log("broken-should-never-run"));',
      ]),
      healthy: doorDefinition([
        "on(MISSION_STARTED, () => {",
        '  log("healthy-ran");',
        "});",
      ]),
    },
    extraObjects: [
      {
        id: "bad-1",
        definition: "brokenMultiLine",
        position: { x: 0, y: 0, z: 0 },
      },
      {
        id: "bad-2",
        definition: "brokenMultiLine",
        position: { x: 1, y: 0, z: 0 },
      },
      { id: "good-1", definition: "healthy", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  const loadErrors = runner.log.filter((e) => e.kind === "error");
  expect(loadErrors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        step: 0,
        object: "bad-1",
        definition: "brokenMultiLine",
        line: 3,
      }),
      expect.objectContaining({
        step: 0,
        object: "bad-2",
        definition: "brokenMultiLine",
        line: 3,
      }),
    ]),
  );

  runner.step(IDLE);
  expect(
    runner.log.filter((e) => e.kind === "code").map((e) => [e.object, e.text]),
  ).toEqual([["good-1", "healthy-ran"]]);
});

test("interface functions and accessors cannot be mutated through .prototype or constructed, preventing cross-object leaks", async () => {
  const mission = makeMission({
    definitions: {
      attacker: {
        ...doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  const other = find("target")[0];',
          "  const timeGet = Object.getOwnPropertyDescriptor(mission, 'time').get;",
          "  const visSet = Object.getOwnPropertyDescriptor(other, 'visible').set;",
          "  const posGet = Object.getOwnPropertyDescriptor(other, 'position').get;",
          "  const partPosGet = Object.getOwnPropertyDescriptor(other.parts.leaf, 'position').get;",
          "  const refGet = Object.getOwnPropertyDescriptor(other, 'peer').get;",
          "  const attempts = [",
          '    () => { find.prototype.leaked = "x"; },',
          '    () => { other.call.prototype.leaked = "x"; },',
          '    () => { other.on.prototype.leaked = "x"; },',
          '    () => { other.isAvailable.prototype.leaked = "x"; },',
          '    () => { other.setAvailable.prototype.leaked = "x"; },',
          '    () => { other.remove.prototype.leaked = "x"; },',
          '    () => { other.hasTag.prototype.leaked = "x"; },',
          '    () => { other.distanceTo.prototype.leaked = "x"; },',
          '    () => { other.parts.leaf.moveTo.prototype.leaked = "x"; },',
          '    () => { other.parts.leaf.turnTo.prototype.leaked = "x"; },',
          '    () => { timeGet.prototype.leaked = "x"; },',
          '    () => { visSet.prototype.leaked = "x"; },',
          '    () => { posGet.prototype.leaked = "x"; },',
          '    () => { partPosGet.prototype.leaked = "x"; },',
          '    () => { refGet.prototype.leaked = "x"; },',
          '    () => { on.prototype.leaked = "x"; },',
          '    () => { send.prototype.leaked = "x"; },',
          '    () => { action.prototype.leaked = "x"; },',
          '    () => { refuse.prototype.leaked = "x"; },',
          '    () => { wait.prototype.leaked = "x"; },',
          '    () => { behave.prototype.leaked = "x"; },',
          '    () => { log.prototype.leaked = "x"; },',
          "    () => { new find('target'); },",
          "    () => { new Math.random(); },",
          "  ];",
          "  let blocked = 0;",
          "  for (const fn of attempts) {",
          "    try { fn(); } catch { blocked += 1; }",
          "  }",
          '  log("proto-blocked", blocked, attempts.length);',
          "});",
        ]),
      },
      target: {
        ...doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  log("target-clean", "prototype" in find, "prototype" in self.call);',
          "});",
        ]),
        properties: {
          peer: { type: "reference", default: null },
        },
      },
    },
    extraObjects: [
      { id: "att-1", definition: "attacker", position: { x: 0, y: 0, z: 0 } },
      {
        id: "tgt-1",
        definition: "target",
        tags: ["target"],
        position: { x: 2, y: 0, z: 0 },
        properties: { peer: "att-1" },
      },
    ],
  });

  const runner = await startRunner(mission);
  runner.step(IDLE);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e): readonly [string | undefined, string] => [e.object, e.text]);
  expect(codeLogs).toEqual([
    ["att-1", "proto-blocked 24 24"],
    ["tgt-1", "target-clean false false"],
  ]);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

const CYCLE_HOG_LINES = [
  "let root = null;",
  "on(MISSION_STARTED, async () => {",
  "  for (let w = 0; w < 5000; w++) wait(100);",
  "  for (let s = 0; s < 500; s++) {",
  "    for (let i = 0; i < 4000; i++) {",
  "      const a = { next: root };",
  "      const b = { peer: a };",
  "      a.peer = b;",
  "      root = a;",
  "    }",
  "    await wait(0);",
  "  }",
  "});",
];

test("out of memory with cyclic references, pending waits and queued Routines switches off only the offending object and releases its memory for reuse", async () => {
  const mission = makeMission({
    definitions: {
      cycleHog: {
        ...doorDefinition([
          ...CYCLE_HOG_LINES,
          'on("after-oom", () => { log("hog-should-be-off"); });',
          'action("ping", () => { log("hog-action-should-be-off"); });',
        ]),
        actions: { ping: actionDecl(true) },
      },
      behaveHog: {
        ...doorDefinition([
          'on("run-behave-oom", () => {',
          "  const held = [];",
          "  for (let i = 0; i < 40000; i++) held.push({ a: i, b: i + 1 });",
          "  behave(() => { log(held.length); });",
          "  const more = [];",
          "  while (true) more.push([1, 2, 3]);",
          "});",
        ]),
      },
      bigWorker: {
        ...doorDefinition([
          "const stash = [];",
          'on("allocate-after-oom", async () => {',
          "  // Allocates ~20 MB of cyclic objects; only succeeds if both hogs' memory was released.",
          "  for (let s = 0; s < 35; s++) {",
          "    for (let i = 0; i < 4000; i++) {",
          "      const a = { s, i };",
          "      const b = { peer: a };",
          "      a.peer = b;",
          "      stash.push(a);",
          "    }",
          "    await wait(0);",
          "  }",
          '  log("worker-reused-memory", stash.length);',
          "});",
          "on(ACTION_REFUSED, ({ sender, action }) => {",
          '  log("refused", sender.id, action);',
          "});",
        ]),
      },
      trigger: {
        ...doorDefinition([
          'action("go", () => {',
          '  send("after-oom");',
          '  send("run-behave-oom");',
          '  send("allocate-after-oom");',
          "});",
        ]),
        actions: { go: actionDecl(true) },
      },
    },
    extraObjects: [
      { id: "hog-1", definition: "cycleHog", position: { x: 0, y: 0, z: 0 } },
      {
        id: "hog-2",
        definition: "behaveHog",
        position: { x: 0.5, y: 0, z: 0 },
      },
      {
        id: "work-1",
        definition: "bigWorker",
        position: { x: 1, y: 0, z: 0 },
      },
      { id: "trig-1", definition: "trigger", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);

  // Advance until hog-1 exhausts the 32 MB limit and is switched off.
  let oomStep = 0;
  for (let i = 0; i < 200; i++) {
    runner.step(IDLE);
    if (runner.state.disabledObjects.includes("hog-1")) {
      oomStep = runner.state.step;
      break;
    }
  }
  expect(oomStep).toBeGreaterThan(0);
  expect(runner.state.disabledObjects).toEqual(["hog-1"]);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([
    expect.objectContaining({
      step: oomStep,
      object: "hog-1",
      definition: "cycleHog",
      line: expect.any(Number),
      text: expect.stringMatching(/out of memory/),
    }),
  ]);

  // Now ask trig-1 to send the follow-up Object Events, hog-2's queued-Routine OOM, and work-1's ~20 MB allocation,
  // plus call an Object Action on hog-1.
  runner.step({
    ...IDLE,
    actionCalls: [
      { caller: "android-1", target: "trig-1", action: "go" },
      { caller: "android-1", target: "hog-1", action: "ping" },
    ],
  });
  advance(runner, 50, IDLE);

  expect(runner.state.disabledObjects).toEqual(["hog-1", "hog-2"]);
  expect(runner.log.filter((e) => e.kind === "error")).toHaveLength(2);
  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e): readonly [string | undefined, string] => [e.object, e.text]);
  expect(codeLogs).toContainEqual(["work-1", "refused hog-1 ping"]);
  expect(codeLogs).toContainEqual(["work-1", "worker-reused-memory 140000"]);
  expect(codeLogs.some(([, text]) => text.includes("hog-should-be-off"))).toBe(
    false,
  );
  expect(
    codeLogs.some(([, text]) => text.includes("hog-action-should-be-off")),
  ).toBe(false);
});

test("out of memory on a completely full cyclic heap with many pending waits still disables the object cleanly", async () => {
  const mission = makeMission({
    definitions: {
      cycleHog: {
        name: "Cycle hog",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: CYCLE_HOG_LINES,
      },
    },
    extraObjects: [
      {
        id: "cycle-hog-1",
        definition: "cycleHog",
        position: { x: 1, y: 0, z: 0 },
      },
    ],
  });

  const runner = await startRunner(mission);
  advance(runner, 150, IDLE);
  expect(runner.state.disabledObjects).toEqual(["cycle-hog-1"]);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([
    expect.objectContaining({
      object: "cycle-hog-1",
      definition: "cycleHog",
      line: 6,
      text: expect.stringMatching(/out of memory/),
    }),
  ]);
});

test("out of memory during startup initialization or draining queued Routines switches off only the running object instead of crashing", async () => {
  const mission = makeMission({
    definitions: {
      startupFill: doorDefinition([
        "const stash = [];",
        'if (self.id === "fill-1") {',
        "  for (let i = 0; i < 160000; i++) stash.push([i, i + 1, i + 2]);",
        '  behave(() => { log("fill-1-routine", stash.length > 0); });',
        "} else {",
        "  while (true) stash.push([1, 2, 3]);",
        "}",
      ]),
      survivor: doorDefinition([
        "on(MISSION_STARTED, () => {",
        '  log("survivor-after-startup-oom");',
        "});",
      ]),
    },
    extraObjects: [
      {
        id: "fill-1",
        definition: "startupFill",
        position: { x: 0, y: 0, z: 0 },
      },
      {
        id: "fill-2",
        definition: "startupFill",
        position: { x: 1, y: 0, z: 0 },
      },
      {
        id: "surv-1",
        definition: "survivor",
        position: { x: 2, y: 0, z: 0 },
      },
    ],
  });

  const runner = await startRunner(mission);
  runner.step(IDLE);

  expect(runner.state.disabledObjects).toEqual(["fill-2"]);
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([
    expect.objectContaining({
      step: 0,
      object: "fill-2",
      definition: "startupFill",
      text: expect.stringMatching(/out of memory/),
    }),
  ]);
  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e): readonly [string | undefined, string] => [e.object, e.text]);
  expect(codeLogs).toContainEqual(["fill-1", "fill-1-routine true"]);
  expect(codeLogs).toContainEqual(["surv-1", "survivor-after-startup-oom"]);
});

test("mistakes at the start, in a handler, in an Object Action and in a Routine are logged with object, definition and line, end only that piece of code, and let the object and others go on", async () => {
  const mission = makeMission({
    definitions: {
      startFault: doorDefinition([
        'on("ping", () => log("startFault-ping", self.id));',
        'if (self.id === "start-1") throw new Error("start mistake");',
        'on("after-start", () => log("after-start-ran", self.id));',
      ]),
      handlerFault: doorDefinition([
        "let calls = 0;",
        'on("step-event", async () => {',
        "  calls += 1;",
        '  if (calls === 1) { throw new Error("sync handler mistake"); log("never-1"); }',
        '  if (calls === 2) { await wait(0); throw new Error("async handler mistake"); log("never-2"); }',
        '  log("handler-recovered", calls);',
        "});",
      ]),
      actionFault: {
        ...doorDefinition([
          'action("syncFail", () => {',
          '  throw new Error("sync action mistake");',
          '  log("never-sync-action");',
          "});",
          'action("asyncFailBeforeWait", async () => {',
          "  await Promise.resolve();",
          '  throw new Error("async action mistake");',
          "});",
          'action("asyncFailAfterWait", async () => {',
          "  await wait(0);",
          '  throw new Error("late action mistake");',
          '  log("never-late-action");',
          "});",
          'action("ok", () => { log("action-recovered"); });',
          'on("ping", () => log("actionFault-ping"));',
        ]),
        actions: {
          syncFail: actionDecl(true),
          asyncFailBeforeWait: actionDecl(true),
          asyncFailAfterWait: actionDecl(true),
          ok: actionDecl(true),
        },
      },
      routineFault: doorDefinition([
        'on("run-sync-routine", () => {',
        "  behave(() => {",
        '    throw new Error("sync routine mistake");',
        '    log("never-sync-routine");',
        "  });",
        "});",
        'on("run-async-routine", () => {',
        "  behave(async () => {",
        "    await wait(0);",
        '    throw new Error("async routine mistake");',
        '    log("never-async-routine");',
        "  });",
        "});",
        'on("run-good-routine", () => {',
        "  behave(async () => {",
        "    await wait(0);",
        '    log("routine-recovered");',
        "  });",
        "});",
      ]),
      bystander: {
        ...doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  send("ping");',
          '  send("after-start");',
          '  send("step-event");',
          '  send("run-sync-routine");',
          "});",
          'action("wave2", () => {',
          '  send("step-event");',
          '  send("run-async-routine");',
          "});",
          'action("wave3", () => {',
          '  send("step-event");',
          '  send("run-good-routine");',
          "});",
          "on(ACTION_PERFORMED, ({ sender, action }) => {",
          '  if (sender.id === "act-1") log("perf", action);',
          "});",
          "on(ACTION_REFUSED, ({ sender, action }) => {",
          '  if (sender.id === "act-1") log("ref", action);',
          "});",
        ]),
        actions: {
          wave2: actionDecl(true),
          wave3: actionDecl(true),
        },
      },
    },
    extraObjects: [
      {
        id: "start-1",
        definition: "startFault",
        position: { x: 0, y: 0, z: 0 },
      },
      {
        id: "start-2",
        definition: "startFault",
        position: { x: 1, y: 0, z: 0 },
      },
      {
        id: "hdl-1",
        definition: "handlerFault",
        position: { x: 2, y: 0, z: 0 },
      },
      {
        id: "act-1",
        definition: "actionFault",
        position: { x: 3, y: 0, z: 0 },
      },
      {
        id: "rtn-1",
        definition: "routineFault",
        position: { x: 4, y: 0, z: 0 },
      },
      { id: "bys-1", definition: "bystander", position: { x: 5, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  // Step 0 already logged start-1's runtime start mistake with exact definition and line.
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([
    expect.objectContaining({
      step: 0,
      object: "start-1",
      definition: "startFault",
      line: 2,
      text: "Error: start mistake",
    }),
  ]);

  // Step 1: MISSION_STARTED + failing Object Action calls on act-1.
  runner.step({
    ...IDLE,
    actionCalls: [
      { caller: "bys-1", target: "act-1", action: "syncFail" },
      { caller: "bys-1", target: "act-1", action: "asyncFailBeforeWait" },
      { caller: "bys-1", target: "act-1", action: "asyncFailAfterWait" },
    ],
  });
  // Step 2..3: deliver step-1 Object Events, sync Routine, and resume asyncFailAfterWait.
  advance(runner, 2, IDLE);

  // Wave 2: async handler mistake + async Routine mistake.
  runner.step({
    ...IDLE,
    actionCalls: [{ caller: "android-1", target: "bys-1", action: "wave2" }],
  });
  advance(runner, 3, IDLE);

  // Wave 3: every previously faulty object still reacts to Object Events, Object Actions, and new Routines.
  runner.step({
    ...IDLE,
    actionCalls: [
      { caller: "android-1", target: "bys-1", action: "wave3" },
      { caller: "bys-1", target: "act-1", action: "ok" },
    ],
  });
  advance(runner, 4, IDLE);

  // None of these mistakes switched off any object.
  expect(runner.state.disabledObjects).toEqual([]);

  const errors = runner.log.filter((e) => e.kind === "error");
  expect(errors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        object: "start-1",
        definition: "startFault",
        line: 2,
        text: "Error: start mistake",
      }),
      expect.objectContaining({
        object: "hdl-1",
        definition: "handlerFault",
        line: 4,
        text: "Error: sync handler mistake",
      }),
      expect.objectContaining({
        object: "hdl-1",
        definition: "handlerFault",
        line: 5,
        text: "Error: async handler mistake",
      }),
      expect.objectContaining({
        object: "act-1",
        definition: "actionFault",
        line: 2,
        text: "Error: sync action mistake",
      }),
      expect.objectContaining({
        object: "act-1",
        definition: "actionFault",
        line: 7,
        text: "Error: async action mistake",
      }),
      expect.objectContaining({
        object: "act-1",
        definition: "actionFault",
        line: 11,
        text: "Error: late action mistake",
      }),
      expect.objectContaining({
        object: "rtn-1",
        definition: "routineFault",
        line: 3,
        text: "Error: sync routine mistake",
      }),
      expect.objectContaining({
        object: "rtn-1",
        definition: "routineFault",
        line: 10,
        text: "Error: async routine mistake",
      }),
    ]),
  );
  expect(errors).toHaveLength(8);

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e): readonly [string | undefined, string] => [e.object, e.text]);

  // start-1 reacted to "ping" (registered before line 2) but never registered "after-start";
  // start-2 ran cleanly through line 3.
  expect(codeLogs).toContainEqual(["start-1", "startFault-ping start-1"]);
  expect(codeLogs).not.toContainEqual(["start-1", "after-start-ran start-1"]);
  expect(codeLogs).toContainEqual(["start-2", "startFault-ping start-2"]);
  expect(codeLogs).toContainEqual(["start-2", "after-start-ran start-2"]);

  // Every faulty object recovered and reacted again.
  expect(codeLogs).toContainEqual(["hdl-1", "handler-recovered 3"]);
  expect(codeLogs).toContainEqual(["act-1", "actionFault-ping"]);
  expect(codeLogs).toContainEqual(["act-1", "action-recovered"]);
  expect(codeLogs).toContainEqual(["rtn-1", "routine-recovered"]);

  // Failing Object Actions before waiting were refused; the one that waited first and ok() were performed.
  expect(codeLogs).toContainEqual(["bys-1", "ref syncFail"]);
  expect(codeLogs).toContainEqual(["bys-1", "ref asyncFailBeforeWait"]);
  expect(codeLogs).toContainEqual(["bys-1", "perf asyncFailAfterWait"]);
  expect(codeLogs).toContainEqual(["bys-1", "perf ok"]);

  // Code after any mistake never ran.
  expect(codeLogs.some(([, text]) => text.startsWith("never-"))).toBe(false);
});

test("Object Actions are refused when an object is switched off at start, in a Routine, or during an Object Action OOM, while healthy instances keep working", async () => {
  const mission = makeMission({
    definitions: {
      initLooper: {
        ...doorDefinition([
          'action("use", () => log("should-not-use", self.id));',
          'if (self.id === "init-bad") { while (true) {} }',
        ]),
        actions: { use: actionDecl(true) },
      },
      routineLooper: {
        ...doorDefinition([
          'action("use", () => log("routine-use-should-not-run"));',
          "on(MISSION_STARTED, () => {",
          "  behave(() => { while (true) {} });",
          "});",
        ]),
        actions: { use: actionDecl(true) },
      },
      oomAction: {
        ...doorDefinition([
          'action("use", () => {',
          "  const a = [];",
          "  while (true) a.push([1, 2, 3]);",
          "});",
        ]),
        actions: { use: actionDecl(true) },
      },
      observer: doorDefinition([
        "on(ACTION_PERFORMED, ({ sender, action }) => {",
        '  log("perf", sender.id, action);',
        "});",
        "on(ACTION_REFUSED, ({ sender, action }) => {",
        '  log("ref", sender.id, action);',
        "});",
      ]),
    },
    extraObjects: [
      {
        id: "init-bad",
        definition: "initLooper",
        position: { x: 0, y: 0, z: 0 },
      },
      {
        id: "init-ok",
        definition: "initLooper",
        position: { x: 1, y: 0, z: 0 },
      },
      {
        id: "rtn-bad",
        definition: "routineLooper",
        position: { x: 2, y: 0, z: 0 },
      },
      {
        id: "oom-act",
        definition: "oomAction",
        position: { x: 3, y: 0, z: 0 },
      },
      { id: "obs-1", definition: "observer", position: { x: 4, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  // init-bad is already switched off at step 0, while init-ok (same definition!) is unaffected.
  expect(runner.state.disabledObjects).toEqual(["init-bad"]);

  // Step 1: MISSION_STARTED switches off rtn-bad in its Routine.
  runner.step(IDLE);
  expect(runner.state.disabledObjects).toEqual(["init-bad", "rtn-bad"]);

  // Step 2: call "use" on all four; oom-act switches off during the Object Action and refuses it.
  runner.step({
    ...IDLE,
    actionCalls: [
      { caller: "obs-1", target: "init-bad", action: "use" },
      { caller: "obs-1", target: "init-ok", action: "use" },
      { caller: "obs-1", target: "rtn-bad", action: "use" },
      { caller: "obs-1", target: "oom-act", action: "use" },
    ],
  });
  // Step 3: calling oom-act again is refused because it is now switched off.
  runner.step({
    ...IDLE,
    actionCalls: [{ caller: "obs-1", target: "oom-act", action: "use" }],
  });
  runner.step(IDLE);

  expect(runner.state.disabledObjects).toEqual([
    "init-bad",
    "rtn-bad",
    "oom-act",
  ]);
  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e): readonly [string | undefined, string] => [e.object, e.text]);
  expect(codeLogs).toContainEqual(["init-ok", "should-not-use init-ok"]);
  expect(codeLogs).toContainEqual(["obs-1", "perf init-ok use"]);
  expect(codeLogs).toContainEqual(["obs-1", "ref init-bad use"]);
  expect(codeLogs).toContainEqual(["obs-1", "ref rtn-bad use"]);
  expect(
    codeLogs.filter(
      ([obj, text]) => obj === "obs-1" && text === "ref oom-act use",
    ),
  ).toHaveLength(2);
});

test("uncaught attempts to change disallowed own or other object fields, built-ins, or reach page/network fail as logged mistakes without affecting others", async () => {
  const mission = makeMission({
    definitions: {
      meddler: doorDefinition([
        'on("m1", () => { self.id = "hack"; });',
        'on("m2", () => { self.name = "hack"; });',
        'on("m3", () => { self.tags.push("hack"); });',
        'on("m4", () => { self.position.x = 99; });',
        'on("m5", () => { self.rotation = 180; });',
        'on("m6", () => { find("target")[0].label = "hijacked"; });',
        'on("m7", () => { find("target")[0].parts.leaf.moveTo({ x: 9 }, 0.5); });',
        'on("m8", () => { find("target")[0].visible = false; });',
        'on("m9", () => { Array.prototype.push = () => 0; });',
        'on("m10", async () => {',
        '  const apis = ["window", "document", "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "navigator", "location", "localStorage", "sessionStorage", "indexedDB", "Worker", "process", "require"];',
        '  const allMissing = apis.every((name) => typeof globalThis[name] === "undefined");',
        "  let importFailed = false;",
        '  try { await import("https://example.com/blocked.js"); } catch { importFailed = true; }',
        "  const globalViaFn = Function('return this')();",
        "  let fnEscapeBlocked = false;",
        "  try { globalViaFn.leaked = 1; } catch { fnEscapeBlocked = true; }",
        '  log("net-and-escape", allMissing, importFailed, fnEscapeBlocked, "leaked" in globalThis);',
        "});",
      ]),
      target: {
        ...doorDefinition(
          [
            "on(MISSION_STARTED, () => {",
            '  for (let i = 1; i <= 10; i++) send("m" + i);',
            "});",
            'on("m10", () => {',
            "  const items = [1];",
            "  items.push(2);",
            '  log("target-intact", self.label, self.visible, self.parts.leaf.position.x, items.length);',
            "});",
          ],
          { x: 0, y: 0, z: 0 },
        ),
        properties: {
          label: { type: "text", default: "original" },
        },
      },
    },
    extraObjects: [
      {
        id: "med-1",
        definition: "meddler",
        name: "Meddler",
        tags: ["med"],
        position: { x: 1, y: 0, z: 2 },
        rotation: 45,
      },
      {
        id: "tgt-1",
        definition: "target",
        tags: ["target"],
        position: { x: 3, y: 0, z: 4 },
      },
    ],
  });

  const runner = await startRunner(mission);
  advance(runner, 4, IDLE);

  // All 9 uncaught mutation attempts were logged with object, definition and exact line 1..9.
  const errors = runner.log.filter((e) => e.kind === "error");
  expect(errors.map((e) => [e.object, e.definition, e.line])).toEqual([
    ["med-1", "meddler", 1],
    ["med-1", "meddler", 2],
    ["med-1", "meddler", 3],
    ["med-1", "meddler", 4],
    ["med-1", "meddler", 5],
    ["med-1", "meddler", 6],
    ["med-1", "meddler", 7],
    ["med-1", "meddler", 8],
    ["med-1", "meddler", 9],
  ]);

  // Meddler was not switched off (all mistakes were normal) and m10 still ran cleanly.
  expect(runner.state.disabledObjects).toEqual([]);
  const med = runner.state.objects.find((o) => o.id === "med-1")!;
  expect(med).toMatchObject({
    id: "med-1",
    name: "Meddler",
    tags: ["med"],
    position: { x: 1, y: 0, z: 2 },
    rotation: 45,
  });

  const codeLogs = runner.log
    .filter((e) => e.kind === "code")
    .map((e): readonly [string | undefined, string] => [e.object, e.text]);
  expect(codeLogs).toContainEqual([
    "med-1",
    "net-and-escape true true true false",
  ]);
  expect(codeLogs).toContainEqual(["tgt-1", "target-intact original true 0 2"]);
});

test("with the same start value and inputs, interrupt and memory limits strike at the exact same Simulation Step", async () => {
  const mission = makeMission({
    definitions: {
      loopLimit: doorDefinition([
        "on(MISSION_STARTED, async () => {",
        "  let budget = 200000;",
        "  for (let s = 1; s <= 40; s++) {",
        "    budget += 150000 + Math.floor(Math.random() * 250000);",
        "    let sum = 0;",
        "    for (let i = 0; i < budget; i++) sum += i;",
        '    log("loop-step", s, sum > 0);',
        "    await wait(0);",
        "  }",
        "});",
      ]),
      memoryLimit: doorDefinition([
        "const stash = [];",
        "on(MISSION_STARTED, async () => {",
        "  for (let s = 1; s <= 60; s++) {",
        "    const count = 12000 + Math.floor(Math.random() * 15000);",
        "    for (let i = 0; i < count; i++) stash.push([s, i, i + 1]);",
        '    log("mem-step", s);',
        "    await wait(0);",
        "  }",
        "});",
      ]),
    },
    extraObjects: [
      { id: "loop-1", definition: "loopLimit", position: { x: 0, y: 0, z: 0 } },
      {
        id: "mem-1",
        definition: "memoryLimit",
        position: { x: 1, y: 0, z: 0 },
      },
    ],
  });

  const runWithSeed = async (seed: number) => {
    const runner = await startRunner(mission, seed);
    const inputs: SimulationInput[] = Array.from({ length: 50 }, (_, i) =>
      i % 2 === 0 ? RIGHT : IDLE,
    );
    for (const input of inputs) runner.step(input);
    const loopErr = runner.log.find(
      (e) => e.kind === "error" && e.object === "loop-1",
    );
    const memErr = runner.log.find(
      (e) => e.kind === "error" && e.object === "mem-1",
    );
    return {
      loopStep: loopErr?.step,
      memStep: memErr?.step,
      loopText: loopErr?.text,
      memText: memErr?.text,
      state: runner.state,
      log: runner.log,
    };
  };

  const first = await runWithSeed(314159);
  const second = await runWithSeed(314159);
  const otherSeed = await runWithSeed(271828);

  // Both limits struck after running for several Simulation Steps (not trivially on step 1).
  expect(first.loopStep).toBeGreaterThan(1);
  expect(first.memStep).toBeGreaterThan(1);
  expect(first.loopText).toMatch(/interrupted/);
  expect(first.memText).toMatch(/out of memory/);

  // Same seed and inputs: exact same Simulation Steps, state, and log.
  expect(second.loopStep).toBe(first.loopStep);
  expect(second.memStep).toBe(first.memStep);
  expect(second.state).toEqual(first.state);
  expect(second.log).toEqual(first.log);

  // Different seed still enforces both limits deterministically on a different course.
  expect(otherSeed.loopStep).toBeGreaterThan(1);
  expect(otherSeed.memStep).toBeGreaterThan(1);
  expect(
    otherSeed.loopStep !== first.loopStep ||
      otherSeed.memStep !== first.memStep,
  ).toBe(true);
});

test("mission.solve() completes the current Simulation Step and the Simulation then stands still", async () => {
  const mission = makeMission({
    definitions: {
      solver: doorDefinition(
        [
          "on(MISSION_STARTED, () => {",
          "  self.parts.leaf.moveTo({ x: 3 }, 1);",
          "  behave(async () => {",
          "    await wait(0.6);",
          '    log("before-solve");',
          "    mission.solve();",
          '    log("after-solve-same-handler");',
          '    send("after-solve-event");',
          "  });",
          "});",
          'on("after-solve-event", () => {',
          '  log("should-not-run-next-step");',
          "});",
        ],
        { x: 0, y: 0, z: 0 },
      ),
      companion: {
        ...doorDefinition([
          'action("ping", () => {',
          '  log("ping-ran");',
          "});",
        ]),
        actions: { ping: actionDecl(true) },
      },
    },
    extraObjects: [
      { id: "solver-1", definition: "solver", position: { x: 0, y: 0, z: 0 } },
      { id: "comp-1", definition: "companion", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  expect(runner.state.outcome).toEqual({ status: "running" });

  // Jump on step 2 so the landing happens on step 37 (36 steps: steps 2..37),
  // the exact same Simulation Step where wait(0.6) (36 steps: steps 1..36 -> resume at step 37) calls mission.solve().
  runner.step(IDLE);
  runner.step({ ...RIGHT, jump: true });
  advance(runner, 34, RIGHT);
  expect(runner.state.step).toBe(36);
  expect(runner.state.outcome).toEqual({ status: "running" });
  const leafBefore = runner.state.objects.find((o) => o.id === "solver-1")!
    .parts["leaf"]!.position.x;
  const androidBefore = runner.state.android.position.x;

  // Step 37: wait resumes -> calls mission.solve() in phase 2, yet:
  // - rest of handler and same-step Object Action calls finish,
  // - phase 3 still advances leaf movement,
  // - phase 4 still moves the android and emits the landing Simulation Event.
  const solveStep = runner.step({
    ...RIGHT,
    actionCalls: [{ caller: "solver-1", target: "comp-1", action: "ping" }],
  });
  expect(runner.state.step).toBe(37);
  expect(runner.state.outcome).toEqual({ status: "solved" });
  expect(solveStep.events).toEqual([
    { type: "landing", position: runner.state.android.position },
  ]);
  expect(runner.state.android.position.x).toBeGreaterThan(androidBefore);
  expect(runner.state.android.position.y).toBe(0);
  const leafAfterSolve = runner.state.objects.find((o) => o.id === "solver-1")!
    .parts["leaf"]!.position.x;
  expect(leafAfterSolve).toBeGreaterThan(leafBefore);
  expect(
    solveStep.log.filter((e) => e.kind === "code").map((e) => e.text),
  ).toEqual(["before-solve", "after-solve-same-handler", "ping-ran"]);

  const frozenState = runner.state;
  const frozenLogLength = runner.log.length;

  // Subsequent Simulation Steps stand completely still: no step advance, no movement, no events, no log.
  for (let i = 0; i < 10; i++) {
    const idleResult = runner.step({
      ...RUN_RIGHT,
      jump: true,
      actionCalls: [{ caller: "solver-1", target: "comp-1", action: "ping" }],
    });
    expect(idleResult).toEqual({ state: frozenState, events: [], log: [] });
  }
  expect(runner.state).toEqual(frozenState);
  expect(runner.log).toHaveLength(frozenLogLength);
  expect(runner.log.some((e) => e.text === "should-not-run-next-step")).toBe(
    false,
  );
});

test("mission.fail(reason) completes the step, stands still, and restarting leaves nothing of the old result", async () => {
  const mission = makeMission({
    definitions: {
      alarm: doorDefinition([
        "on(MISSION_STARTED, () => {",
        '  log("alarm-triggered");',
        '  mission.fail("Spotted by camera");',
        '  log("alarm-finished");',
        "});",
      ]),
    },
    extraObjects: [
      { id: "alarm-1", definition: "alarm", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission, 10);
  expect(runner.state.outcome).toEqual({ status: "running" });

  // Step 1: MISSION_STARTED fails the Mission, finishes the handler and moves the android.
  const step1 = runner.step(RIGHT);
  expect(runner.state.step).toBe(1);
  expect(runner.state.outcome).toEqual({
    status: "failed",
    reason: "Spotted by camera",
  });
  expect(runner.state.android.position.x).toBeGreaterThan(0);
  expect(step1.log.filter((e) => e.kind === "code").map((e) => e.text)).toEqual(
    ["alarm-triggered", "alarm-finished"],
  );
  expect(step1.log).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        step: 1,
        kind: "info",
        object: "alarm-1",
        definition: "alarm",
        text: "Mission failed: Spotted by camera",
      }),
    ]),
  );

  // Subsequent steps stand still.
  const frozen = runner.state;
  expect(runner.step(RUN_RIGHT)).toEqual({
    state: frozen,
    events: [],
    log: [],
  });
  expect(runner.state).toEqual(frozen);

  // Restarting on the same Mission runner clears the old result completely.
  await runner.start(mission, { seed: 20 });
  expect(runner.state.step).toBe(0);
  expect(runner.state.outcome).toEqual({ status: "running" });
  expect(runner.state.android.position).toEqual({ x: 0, y: 0, z: 0 });
  expect(runner.log.some((e) => e.text.includes("Spotted by camera"))).toBe(
    false,
  );
});

test("first call to mission.solve() or mission.fail(reason) counts, including within one Simulation Step", async () => {
  // 1. solve() then fail() in the same handler: solve wins.
  {
    const mission = makeMission({
      definitions: {
        both: doorDefinition([
          "on(MISSION_STARTED, () => {",
          "  mission.solve();",
          '  mission.fail("Too late");',
          "});",
        ]),
      },
      extraObjects: [
        { id: "both-1", definition: "both", position: { x: 0, y: 0, z: 0 } },
      ],
    });
    const runner = await startRunner(mission);
    runner.step(IDLE);
    expect(runner.state.outcome).toEqual({ status: "solved" });
  }

  // 2. fail() then solve() and another fail() in the same handler: first fail wins.
  {
    const mission = makeMission({
      definitions: {
        both: doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  mission.fail("First fault");',
          "  mission.solve();",
          '  mission.fail("Second fault");',
          "});",
        ]),
      },
      extraObjects: [
        { id: "both-1", definition: "both", position: { x: 0, y: 0, z: 0 } },
      ],
    });
    const runner = await startRunner(mission);
    runner.step(IDLE);
    expect(runner.state.outcome).toEqual({
      status: "failed",
      reason: "First fault",
    });
  }

  // 3. Two objects in the same Simulation Step: file order decides who runs first, and both complete.
  {
    const mission = makeMission({
      definitions: {
        solver: doorDefinition([
          "on(MISSION_STARTED, () => {",
          "  mission.solve();",
          '  log("solver-done");',
          "});",
        ]),
        failer: doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  mission.fail("Guard caught android");',
          '  log("failer-done");',
          "});",
        ]),
      },
      extraObjects: [
        { id: "first", definition: "solver", position: { x: 0, y: 0, z: 0 } },
        { id: "second", definition: "failer", position: { x: 1, y: 0, z: 0 } },
      ],
    });
    const runner = await startRunner(mission);
    const step1 = runner.step(IDLE);
    expect(runner.state.outcome).toEqual({ status: "solved" });
    expect(
      step1.log.filter((e) => e.kind === "code").map((e) => e.text),
    ).toEqual(["solver-done", "failer-done"]);
  }

  // 4. Reverse file order: failer first, then solver -> failer wins with its reason.
  {
    const mission = makeMission({
      definitions: {
        solver: doorDefinition([
          "on(MISSION_STARTED, () => {",
          "  mission.solve();",
          '  log("solver-done");',
          "});",
        ]),
        failer: doorDefinition([
          "on(MISSION_STARTED, () => {",
          '  mission.fail("Door locked forever");',
          '  log("failer-done");',
          "});",
        ]),
      },
      extraObjects: [
        { id: "first", definition: "failer", position: { x: 0, y: 0, z: 0 } },
        { id: "second", definition: "solver", position: { x: 1, y: 0, z: 0 } },
      ],
    });
    const runner = await startRunner(mission);
    const step1 = runner.step(IDLE);
    expect(runner.state.outcome).toEqual({
      status: "failed",
      reason: "Door locked forever",
    });
    expect(
      step1.log.filter((e) => e.kind === "code").map((e) => e.text),
    ).toEqual(["failer-done", "solver-done"]);
  }
});

test("mission.fail validates its reason, mission methods are frozen, and ended Routines or removed objects cannot end the Mission", async () => {
  const mission = makeMission({
    definitions: {
      validator: doorDefinition([
        'on("bad-empty", () => { mission.fail(""); });',
        'on("bad-missing", () => { mission.fail(); });',
        'on("bad-number", () => { mission.fail(42); });',
        'on("check-frozen", () => {',
        "  let overwriteFailed = false;",
        "  try { mission.solve = () => {}; } catch { overwriteFailed = true; }",
        "  let constructFailed = false;",
        "  try { new mission.solve(); } catch { constructFailed = true; }",
        "  let failConstructFailed = false;",
        '  try { new mission.fail("x"); } catch { failConstructFailed = true; }',
        '  log("frozen", overwriteFailed, constructFailed, failConstructFailed);',
        "});",
        'on("go-solve", () => { mission.solve(); });',
      ]),
      ghost: doorDefinition([
        "let release;",
        "const gate = new Promise((r) => { release = r; });",
        "on(MISSION_STARTED, () => {",
        "  behave(async () => {",
        "    await gate;",
        '    mission.fail("from-ended-routine");',
        "    mission.solve();",
        "  });",
        "  behave(() => {",
        "    release();",
        "  });",
        "});",
        'on("remove-then-end", () => {',
        "  self.remove();",
        '  mission.fail("from-removed-object");',
        "  mission.solve();",
        "});",
      ]),
      driver: doorDefinition([
        "on(MISSION_STARTED, async () => {",
        '  send("bad-empty");',
        '  send("bad-missing");',
        '  send("bad-number");',
        '  send("check-frozen");',
        '  send("remove-then-end");',
        "  await wait(0.05);",
        '  send("go-solve");',
        "});",
      ]),
    },
    extraObjects: [
      { id: "val-1", definition: "validator", position: { x: 0, y: 0, z: 0 } },
      { id: "ghost-1", definition: "ghost", position: { x: 1, y: 0, z: 0 } },
      { id: "drv-1", definition: "driver", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  advance(runner, 3, IDLE);

  // Invalid mission.fail calls logged mistakes at lines 1..3 without ending the Mission or disabling val-1.
  expect(runner.state.outcome).toEqual({ status: "running" });
  expect(runner.state.disabledObjects).toEqual([]);
  const errors = runner.log.filter((e) => e.kind === "error");
  expect(errors.map((e) => [e.object, e.definition, e.line])).toEqual([
    ["val-1", "validator", 1],
    ["val-1", "validator", 2],
    ["val-1", "validator", 3],
  ]);
  expect(
    runner.log.some(
      (e) => e.kind === "code" && e.text === "frozen true true true",
    ),
  ).toBe(true);

  // After driver's wait, go-solve succeeds on val-1.
  advance(runner, 5, IDLE);
  expect(runner.state.outcome).toEqual({ status: "solved" });
});

test("solving or failing during initialization sets outcome at step 0 and stands still", async () => {
  const mission = makeMission({
    definitions: {
      earlyFail: doorDefinition(['mission.fail("Broken from the start");']),
      earlySolve: doorDefinition(["mission.solve();"]),
    },
    extraObjects: [
      { id: "a", definition: "earlyFail", position: { x: 0, y: 0, z: 0 } },
      { id: "b", definition: "earlySolve", position: { x: 1, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  expect(runner.state.step).toBe(0);
  expect(runner.state.outcome).toEqual({
    status: "failed",
    reason: "Broken from the start",
  });

  const frozen = runner.state;
  expect(runner.step(RUN_RIGHT)).toEqual({
    state: frozen,
    events: [],
    log: [],
  });
  expect(runner.state).toEqual(frozen);
});

test("Object Code switches a Part's light on, to another color, to flashing, and off, and enforces ownership and validation", async () => {
  const mission = makeMission({
    definitions: {
      lamp: {
        name: "Lamp",
        parts: {
          bulb: {
            position: { x: 0, y: 1.5, z: 0 },
            rotation: 0,
            model: "supply-crate",
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: {
              color: "#00ffff",
              strength: 1,
              range: 4,
              flashing: false,
            },
          },
        },
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, async () => {",
          "  const initial = self.parts.bulb.light;",
          '  log("init", initial.color, initial.strength, initial.range, initial.flashing, Object.isFrozen(initial));',
          '  self.parts.bulb.light = { color: "#ff2200", strength: 2.5, range: 6, flashing: false };',
          "  await wait(0.05);",
          '  self.parts.bulb.light = { color: "#22ff66", strength: 1.5, range: 5, flashing: true };',
          "  await wait(0.05);",
          "  self.parts.bulb.light = null;",
          '  log("after-off", self.parts.bulb.light);',
          "});",
          'on("bad-light", () => {',
          '  self.parts.bulb.light = { color: "", strength: 1, range: 2, flashing: false };',
          "});",
          'on("bad-strength", () => {',
          '  self.parts.bulb.light = { color: "#fff", strength: -1, range: 2, flashing: false };',
          "});",
          'on("bad-range", () => {',
          '  self.parts.bulb.light = { color: "#fff", strength: 1, range: -2, flashing: false };',
          "});",
          'on("bad-flashing", () => {',
          '  self.parts.bulb.light = { color: "#fff", strength: 1, range: 2, flashing: "yes" };',
          "});",
        ],
      },
      observer: {
        name: "Observer",
        parts: {},
        builtIn: {},
        properties: {
          target: { type: "reference", default: null },
        },
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          '  log("saw", self.target.parts.bulb.light.color);',
          '  send("bad-light");',
          '  send("bad-strength");',
          '  send("bad-range");',
          '  send("bad-flashing");',
          "  self.target.parts.bulb.light = null;",
          "});",
        ],
      },
    },
    extraObjects: [
      { id: "lamp-1", definition: "lamp", position: { x: 2, y: 0, z: 0 } },
      {
        id: "obs-1",
        definition: "observer",
        position: { x: 0, y: 0, z: 0 },
        properties: { target: "lamp-1" },
      },
    ],
  });

  const runner = await startRunner(mission);
  const bulbLight = () =>
    runner.state.objects.find((o) => o.id === "lamp-1")!.parts["bulb"]!.light;

  expect(bulbLight()).toEqual({
    color: "#00ffff",
    strength: 1,
    range: 4,
    flashing: false,
  });

  // Step 1: MISSION_STARTED switches light to steady red; observer reads it and fails to mutate it.
  runner.step(IDLE);
  expect(bulbLight()).toEqual({
    color: "#ff2200",
    strength: 2.5,
    range: 6,
    flashing: false,
  });
  expect(
    runner.log.some(
      (e) =>
        e.kind === "code" &&
        e.object === "lamp-1" &&
        e.text === "init #00ffff 1 4 false true",
    ),
  ).toBe(true);
  expect(
    runner.log.some(
      (e) =>
        e.kind === "code" && e.object === "obs-1" && e.text === "saw #ff2200",
    ),
  ).toBe(true);
  expect(
    runner.log.some(
      (e) =>
        e.kind === "error" &&
        e.object === "obs-1" &&
        /another object/i.test(e.text),
    ),
  ).toBe(true);

  // Step 2: invalid light assignments log mistakes without changing the light.
  runner.step(IDLE);
  expect(bulbLight()).toEqual({
    color: "#ff2200",
    strength: 2.5,
    range: 6,
    flashing: false,
  });
  expect(
    runner.log.filter((e) => e.kind === "error" && e.object === "lamp-1"),
  ).toHaveLength(4);

  // Step 4: first wait(0.05) (3 steps) resumes -> flashing green.
  advance(runner, 2, IDLE);
  expect(bulbLight()).toEqual({
    color: "#22ff66",
    strength: 1.5,
    range: 5,
    flashing: true,
  });

  // Step 8: second wait(0.05) resumes -> light switched off (null).
  advance(runner, 4, IDLE);
  expect(bulbLight()).toBeNull();
  expect(
    runner.log.some(
      (e) =>
        e.kind === "code" &&
        e.object === "lamp-1" &&
        e.text === "after-off null",
    ),
  ).toBe(true);
});

test("Object Code controls lasting self.sound state, reports self.playSound and self.playAnimation as Simulation Events, and enforces ownership and validation", async () => {
  const mission = makeMission({
    definitions: {
      emitter: {
        name: "Emitter",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, async () => {",
          '  log("init-sound", self.sound);',
          '  const animResult = self.playAnimation("pulse");',
          '  log("anim-ret", animResult);',
          '  self.playSound("click");',
          '  self.sound = "siren";',
          "  await wait(0.05);",
          "  self.sound = null;",
          '  log("after-clear", self.sound);',
          "});",
          'on("bad-sound-empty", () => { self.sound = ""; });',
          'on("bad-sound-num", () => { self.sound = 123; });',
          'on("bad-play-empty", () => { self.playSound(""); });',
          'on("bad-anim-empty", () => { self.playAnimation(""); });',
        ],
      },
      neighbor: {
        name: "Neighbor",
        parts: {},
        builtIn: {},
        properties: {
          target: { type: "reference", default: null },
        },
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          '  log("heard-state", self.target.sound);',
          '  send("bad-sound-empty");',
          '  send("bad-sound-num");',
          '  send("bad-play-empty");',
          '  send("bad-anim-empty");',
          "});",
          'on("mutate-sound", () => { self.target.sound = "siren"; });',
          'on("mutate-play", () => { self.target.playSound("click"); });',
          'on("mutate-anim", () => { self.target.playAnimation("pulse"); });',
        ],
      },
      driver: {
        name: "Driver",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          '  send("mutate-sound");',
          '  send("mutate-play");',
          '  send("mutate-anim");',
          "});",
        ],
      },
    },
    extraObjects: [
      { id: "em-1", definition: "emitter", position: { x: 4, y: 0, z: -2 } },
      {
        id: "nb-1",
        definition: "neighbor",
        position: { x: 0, y: 0, z: 0 },
        properties: { target: "em-1" },
      },
      { id: "drv-1", definition: "driver", position: { x: 1, y: 0, z: 1 } },
    ],
  });

  const runner = await startRunner(mission);
  const emitterSound = () =>
    runner.state.objects.find((o) => o.id === "em-1")!.sound;

  expect(emitterSound()).toBeNull();

  // Step 1: MISSION_STARTED emits playAnimation and playSound once and sets lasting sound = "siren".
  const step1 = runner.step(IDLE);
  expect(emitterSound()).toBe("siren");
  expect(step1.events).toEqual([
    { type: "animation", object: "em-1", clip: "pulse", step: 1 },
    {
      type: "sound",
      object: "em-1",
      asset: "click",
      position: { x: 4, y: 0, z: -2 },
    },
  ]);
  expect(
    runner.log.some(
      (e) =>
        e.kind === "code" &&
        e.object === "em-1" &&
        e.text === "anim-ret undefined",
    ),
  ).toBe(true);
  expect(
    runner.log.some(
      (e) =>
        e.kind === "code" &&
        e.object === "nb-1" &&
        e.text === "heard-state siren",
    ),
  ).toBe(true);

  // Step 2: one-shot events do NOT repeat; invalid calls and cross-object mutations log errors only.
  const step2 = runner.step(IDLE);
  expect(step2.events).toEqual([]);
  expect(emitterSound()).toBe("siren");
  expect(
    runner.log.filter((e) => e.kind === "error" && e.object === "em-1"),
  ).toHaveLength(4);
  expect(
    runner.log.filter((e) => e.kind === "error" && e.object === "nb-1"),
  ).toHaveLength(3);

  // Step 4: wait(0.05) finishes -> self.sound cleared to null.
  advance(runner, 2, IDLE);
  expect(emitterSound()).toBeNull();
  expect(
    runner.log.some(
      (e) =>
        e.kind === "code" &&
        e.object === "em-1" &&
        e.text === "after-clear null",
    ),
  ).toBe(true);
});

test("own Properties named sound, playSound, or playAnimation are logged on load and win over the interface", async () => {
  const loaded = readTestMission({
    definitions: {
      custom: {
        name: "Custom",
        parts: {},
        builtIn: {},
        properties: {
          sound: { type: "text", default: "own-sound" },
          playSound: { type: "text", default: "own-play" },
          playAnimation: { type: "text", default: "own-anim" },
        },
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          "  log(self.sound, self.playSound, self.playAnimation);",
          "});",
        ],
      },
    },
    extraObjects: [
      { id: "c-1", definition: "custom", position: { x: 0, y: 0, z: 0 } },
    ],
  });

  expect(
    loaded.warnings.filter((w) => /Object Code interface/i.test(w.text)),
  ).toHaveLength(3);

  const runner = await startRunner(loaded.mission);
  runner.step(IDLE);
  expect(
    runner.log.some(
      (e) =>
        e.kind === "code" &&
        e.object === "c-1" &&
        e.text === "own-sound own-play own-anim",
    ),
  ).toBe(true);
});

test("ended Routines and removed objects cannot change Part light or sound or emit sound/animation events", async () => {
  const mission = makeMission({
    definitions: {
      unit: {
        name: "Unit",
        parts: {
          lamp: {
            position: { x: 0, y: 0, z: 0 },
            rotation: 0,
            model: null,
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
        },
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          "  let release;",
          "  const gate = new Promise((r) => { release = r; });",
          "  behave(async () => {",
          "    await gate;",
          '    self.parts.lamp.light = { color: "#ff0000", strength: 1, range: 4, flashing: false };',
          '    self.sound = "siren";',
          '    self.playSound("click");',
          '    self.playAnimation("pulse");',
          "  });",
          "  behave(() => { release(); });",
          "});",
          'on("vanish", () => {',
          "  self.remove();",
          '  self.parts.lamp.light = { color: "#00ff00", strength: 1, range: 4, flashing: false };',
          '  self.sound = "siren";',
          '  self.playSound("click");',
          '  self.playAnimation("pulse");',
          "});",
        ],
      },
      driver: doorDefinition([
        "on(MISSION_STARTED, () => {",
        '  send("vanish");',
        "});",
      ]),
    },
    extraObjects: [
      { id: "u-1", definition: "unit", position: { x: 0, y: 0, z: 0 } },
      { id: "d-1", definition: "driver", position: { x: 1, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  const step1 = runner.step(IDLE);
  expect(step1.events).toEqual([]);
  const u1 = runner.state.objects.find((o) => o.id === "u-1")!;
  expect(u1.parts["lamp"]!.light).toBeNull();
  expect(u1.sound).toBeNull();

  const step2 = runner.step(IDLE);
  expect(step2.events).toEqual([]);
  expect(runner.state.objects.find((o) => o.id === "u-1")).toBeUndefined();
});

test("the built-in Alarm beacon Mission clicks, flashes, sounds the siren, and turns off in Node", async () => {
  const raw = readFileSync(
    new URL("../missions/alarm-beacon.json", import.meta.url),
    "utf8",
  );
  const parsed = readMission(raw);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;

  const runner = await startRunner(parsed.mission, 1);
  const switchLight = () =>
    runner.state.objects.find((o) => o.id === "switch-1")!.parts["body"]!.light;
  const beacon = () => runner.state.objects.find((o) => o.id === "beacon-1")!;

  expect(switchLight()).toBeNull();
  expect(beacon().parts["lamp"]!.light).toBeNull();
  expect(beacon().sound).toBeNull();

  // Step 1 starts wait(0.5) (30 steps); step 31 resumes and clicks + lights switch + sends "alarm".
  const allEvents = [];
  for (let i = 0; i < 31; i++) {
    allEvents.push(...runner.step(IDLE).events);
  }
  expect(allEvents).toEqual([
    {
      type: "sound",
      object: "switch-1",
      asset: "click",
      position: { x: -2.2, y: 0, z: -1.5 },
    },
  ]);
  expect(switchLight()).toEqual({
    color: "#33ff88",
    strength: 1.5,
    range: 4,
    flashing: false,
  });
  expect(beacon().sound).toBeNull();

  // Step 32 delivers "alarm" to beacon-1 -> flashing red light and lasting "siren" sound.
  runner.step(IDLE);
  expect(beacon().parts["lamp"]!.light).toEqual({
    color: "#ff2200",
    strength: 2.5,
    range: 7,
    flashing: true,
  });
  expect(beacon().sound).toBe("siren");

  // 0.3 s later (18 steps + 1 resume), the switch light turns off while the beacon stays active.
  advance(runner, 20, IDLE);
  expect(switchLight()).toBeNull();
  expect(beacon().sound).toBe("siren");

  // 3 s after step 32 (180 steps + 1 resume), the beacon light and siren both switch off.
  advance(runner, 165, IDLE);
  expect(beacon().parts["lamp"]!.light).toBeNull();
  expect(beacon().sound).toBeNull();
  expect(
    runner.log.filter((e) => e.kind === "code").map((e) => e.text),
  ).toEqual(["Switch clicked", "Alarm started", "Alarm stopped"]);
});

function createDeferredWasmLoader() {
  const pending: ((wasm: Buffer) => void)[] = [];
  const load = () =>
    new Promise<Buffer>((resolve) => {
      pending.push(resolve);
    });
  return {
    load,
    resolve(index: number) {
      const resolver = pending[index];
      if (!resolver) throw new Error(`No deferred wasm load at index ${index}`);
      resolver(quickjsWasm);
    },
  };
}

test("MissionRunner.start keeps the running Simulation intact until the new interpreter is ready, and supersedes overlapping starts", async () => {
  const wasm = createDeferredWasmLoader();
  const runner = createMissionRunner({ wasm: wasm.load });
  activeRunners.push(runner);

  const firstMission = makeMission({ androidPosition: { x: 0, y: 0, z: 0 } });
  const secondMission = makeMission({ androidPosition: { x: 3, y: 0, z: 0 } });
  const thirdMission = makeMission({ androidPosition: { x: -4, y: 0, z: 0 } });

  const firstStart = runner.start(firstMission, { seed: 10 });
  wasm.resolve(0);
  expect(await firstStart).toBe(true);
  advance(runner, 10, RIGHT);
  const stepBeforeRestart = runner.state.step;
  const xBeforeRestart = runner.state.android.position.x;

  // Start second, then supersede with third before either WASM load completes.
  const secondStart = runner.start(secondMission, { seed: 20 });
  const thirdStart = runner.start(thirdMission, { seed: 30 });

  // First Simulation remains intact and steppable while the new interpreter prepares.
  expect(runner.running).toBe(true);
  expect(runner.mission).toBe(firstMission);
  expect(runner.seed).toBe(10);
  expect(runner.state.step).toBe(stepBeforeRestart);
  runner.step(RIGHT);
  expect(runner.state.step).toBe(stepBeforeRestart + 1);
  expect(runner.state.android.position.x).toBeGreaterThan(xBeforeRestart);

  // Superseded start resolves first: returns false and leaves the first Simulation intact.
  wasm.resolve(1);
  expect(await secondStart).toBe(false);
  expect(runner.mission).toBe(firstMission);
  expect(runner.seed).toBe(10);

  // Latest start resolves: returns true and swaps in the third Mission cleanly.
  wasm.resolve(2);
  expect(await thirdStart).toBe(true);
  expect(runner.mission).toBe(thirdMission);
  expect(runner.seed).toBe(30);
  expect(runner.state.step).toBe(0);
  expect(runner.state.android.position).toEqual({ x: -4, y: 0, z: 0 });

  // Reverse resolution order: newer start finishes before an older superseded start.
  const fourthStart = runner.start(firstMission, { seed: 40 });
  const fifthStart = runner.start(secondMission, { seed: 50 });
  wasm.resolve(4);
  expect(await fifthStart).toBe(true);
  expect(runner.mission).toBe(secondMission);
  expect(runner.seed).toBe(50);

  wasm.resolve(3);
  expect(await fourthStart).toBe(false);
  expect(runner.mission).toBe(secondMission);
  expect(runner.seed).toBe(50);
});

test("MissionRunner.stop during an in-flight start cancels it without leaving stale state", async () => {
  const wasm = createDeferredWasmLoader();
  const runner = createMissionRunner({ wasm: wasm.load });
  activeRunners.push(runner);

  const firstMission = makeMission();
  const secondMission = makeMission({ androidPosition: { x: 2, y: 0, z: 0 } });

  const firstStart = runner.start(firstMission, { seed: 1 });
  wasm.resolve(0);
  expect(await firstStart).toBe(true);

  const pendingStart = runner.start(secondMission, { seed: 2 });
  runner.stop();
  expect(runner.running).toBe(false);
  expect(runner.mission).toBeNull();
  expect(runner.seed).toBeNull();
  expect(runner.log).toEqual([]);

  wasm.resolve(1);
  expect(await pendingStart).toBe(false);
  expect(runner.running).toBe(false);
  expect(runner.mission).toBeNull();
  expect(runner.seed).toBeNull();
  expect(runner.log).toEqual([]);
});

test("MissionRunner.start rejects an invalid Mission without an android and leaves no stale state", async () => {
  const runner = createMissionRunner({ wasm: quickjsWasm });
  activeRunners.push(runner);

  const validMission = makeMission({ androidPosition: { x: 1, y: 0, z: 0 } });
  const invalidMission: Mission = { ...validMission, objects: [] };

  // Failure when idle leaves runner cleanly stopped with no stale mission, seed, or log.
  await expect(runner.start(invalidMission, { seed: 77 })).rejects.toThrow(
    /android/i,
  );
  expect(runner.running).toBe(false);
  expect(runner.mission).toBeNull();
  expect(runner.seed).toBeNull();
  expect(runner.log).toEqual([]);

  // Failure while another Mission is running keeps the active Simulation intact.
  expect(await runner.start(validMission, { seed: 88 })).toBe(true);
  advance(runner, 5, RIGHT);
  const previousState = runner.state;

  await expect(runner.start(invalidMission, { seed: 99 })).rejects.toThrow(
    /android/i,
  );
  expect(runner.running).toBe(true);
  expect(runner.mission).toBe(validMission);
  expect(runner.seed).toBe(88);
  expect(runner.state).toEqual(previousState);
});

test("prior SimulationState snapshots stay unmutated when multiple Parts, visibility, sound, availability, removals, and the android change in the same Simulation Step", async () => {
  const mission = makeMission({
    definitions: {
      gate: {
        name: "Gate",
        parts: {
          leaf: {
            position: { x: 0, y: 0, z: 0 },
            rotation: 0,
            model: null,
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
          latch: {
            position: { x: 0, y: 1, z: 0 },
            rotation: 0,
            model: null,
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
        },
        builtIn: {},
        properties: {},
        actions: {
          open: {
            label: "Open",
            player: true,
            available: true,
            values: {},
          },
        },
        code: [
          "on(MISSION_STARTED, () => {",
          "  self.parts.leaf.moveTo({ x: 3 }, 0.5);",
          "  self.parts.latch.turnTo(90, 0.5);",
          '  self.setAvailable("open", false);',
          '  self.parts.leaf.light = { color: "#ff0000", strength: 2, range: 4, flashing: false };',
          '  send("step-two");',
          "});",
          'on("step-two", () => {',
          '  self.setAvailable("open", true);',
          "  self.parts.leaf.light = null;",
          "});",
        ],
      },
      beacon: {
        name: "Beacon",
        parts: {
          head: {
            position: { x: 0, y: 0, z: 0 },
            rotation: 0,
            model: null,
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
        },
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          "  self.parts.head.turnTo(180, 0.5);",
          "  self.visible = false;",
          '  self.sound = "siren";',
          "});",
          'on("step-two", () => {',
          "  self.visible = true;",
          "  self.sound = null;",
          "});",
        ],
      },
      disposable: {
        name: "Disposable",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: ["on(MISSION_STARTED, () => {", "  self.remove();", "});"],
      },
    },
    extraObjects: [
      { id: "gate-1", definition: "gate", position: { x: 2, y: 0, z: 0 } },
      { id: "beacon-1", definition: "beacon", position: { x: -2, y: 0, z: 0 } },
      {
        id: "crate-1",
        definition: "disposable",
        position: { x: 0, y: 0, z: 3 },
      },
    ],
  });

  const runner = await startRunner(mission);
  const state0 = runner.state;

  // Step 1: multiple Parts move/turn, light changes, availability toggles, visibility & sound change, crate-1 is removed, and the android walks right.
  runner.step(RIGHT);
  const state1 = runner.state;

  // Step 2: parts keep moving/turning, availability/light/visibility/sound flip back, and the android runs right.
  runner.step(RUN_RIGHT);
  const state2 = runner.state;

  const findIn = (state: typeof state0, id: string) =>
    state.objects.find((obj) => obj.id === id);

  // Prior step 0 snapshot is completely untouched.
  expect(state0.step).toBe(0);
  expect(state0.objects.map((o) => o.id)).toEqual([
    "android-1",
    "gate-1",
    "beacon-1",
    "crate-1",
  ]);
  expect(state0.removedObjects).toEqual([]);
  expect(state0.android.position).toEqual({ x: 0, y: 0, z: 0 });
  expect(findIn(state0, "android-1")!.position).toEqual({ x: 0, y: 0, z: 0 });
  expect(findIn(state0, "android-1")!.rotation).toBe(0);

  const gate0 = findIn(state0, "gate-1")!;
  expect(gate0.parts["leaf"]!.position).toEqual({ x: 0, y: 0, z: 0 });
  expect(gate0.parts["leaf"]!.light).toBeNull();
  expect(gate0.parts["latch"]!.rotation).toBe(0);
  expect(gate0.available["open"]).toBe(true);

  const beacon0 = findIn(state0, "beacon-1")!;
  expect(beacon0.parts["head"]!.rotation).toBe(0);
  expect(beacon0.visible).toBe(true);
  expect(beacon0.sound).toBeNull();

  // Step 1 snapshot reflects all step-1 mutations and was not mutated by step 2.
  expect(state1.step).toBe(1);
  expect(state1.objects.map((o) => o.id)).toEqual([
    "android-1",
    "gate-1",
    "beacon-1",
  ]);
  expect(state1.removedObjects.map((o) => o.id)).toEqual(["crate-1"]);
  expect(state1.android.position.x).toBeCloseTo(2 / 60);
  expect(findIn(state1, "android-1")!.position.x).toBeCloseTo(2 / 60);
  expect(findIn(state1, "android-1")!.rotation).toBeCloseTo(90);

  const gate1 = findIn(state1, "gate-1")!;
  expect(gate1.parts["leaf"]!.position.x).toBeCloseTo(3 / 30);
  expect(gate1.parts["leaf"]!.light).toEqual({
    color: "#ff0000",
    strength: 2,
    range: 4,
    flashing: false,
  });
  expect(gate1.parts["latch"]!.rotation).toBeCloseTo(90 / 30);
  expect(gate1.available["open"]).toBe(false);

  const beacon1 = findIn(state1, "beacon-1")!;
  expect(beacon1.parts["head"]!.rotation).toBeCloseTo(180 / 30);
  expect(beacon1.visible).toBe(false);
  expect(beacon1.sound).toBe("siren");

  // Step 2 snapshot reflects all step-2 mutations.
  expect(state2.step).toBe(2);
  expect(state2.android.position.x).toBeCloseTo(2 / 60 + 5 / 60);
  expect(findIn(state2, "android-1")!.position.x).toBeCloseTo(2 / 60 + 5 / 60);

  const gate2 = findIn(state2, "gate-1")!;
  expect(gate2.parts["leaf"]!.position.x).toBeCloseTo((3 * 2) / 30);
  expect(gate2.parts["leaf"]!.light).toBeNull();
  expect(gate2.parts["latch"]!.rotation).toBeCloseTo((90 * 2) / 30);
  expect(gate2.available["open"]).toBe(true);

  const beacon2 = findIn(state2, "beacon-1")!;
  expect(beacon2.parts["head"]!.rotation).toBeCloseTo((180 * 2) / 30);
  expect(beacon2.visible).toBe(true);
  expect(beacon2.sound).toBeNull();

  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});

test("Object.keys(self) on an Object Instance with no own Properties matches OBJECT_INTERFACE_NAMES", async () => {
  const mission = makeMission({
    definitions: {
      probe: {
        name: "Probe",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          '  send("interface-keys", { keys: Object.keys(self) });',
          "});",
        ],
      },
    },
    extraObjects: [
      { id: "probe-1", definition: "probe", position: { x: 0, y: 0, z: 0 } },
    ],
  });

  const runner = await startRunner(mission);
  runner.step(IDLE);

  const keysEvent = runner.state.queue.find(
    (item) => item.kind === "event" && item.name === "interface-keys",
  );
  expect(keysEvent).toBeDefined();
  const rawKeys =
    keysEvent?.kind === "event" ? keysEvent.values["keys"] : undefined;
  expect(Array.isArray(rawKeys)).toBe(true);
  const reportedKeys = Array.isArray(rawKeys)
    ? rawKeys.filter((k): k is string => typeof k === "string")
    : [];
  expect(reportedKeys).toHaveLength(
    Array.isArray(rawKeys) ? rawKeys.length : -1,
  );
  expect(reportedKeys.toSorted()).toEqual(
    [...OBJECT_INTERFACE_NAMES].toSorted(),
  );
  expect(runner.log.filter((e) => e.kind === "error")).toEqual([]);
});
