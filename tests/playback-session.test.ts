import { readFileSync } from "node:fs";
import { afterEach, expect, test } from "vitest";
import { readMission } from "../src/mission-files/index.ts";
import {
  createMissionRunner,
  type MissionRunner,
} from "../src/mission-runner/index.ts";
import {
  createPlaybackSession,
  type FrameScheduler,
  type LoadedMission,
  type PlaybackInput,
  type PlaybackLogger,
  type PlaybackRendering,
  type PlaybackRenderingMountOptions,
  type PlaybackSession,
  type PlaybackSound,
  type PlaybackSoundMountOptions,
} from "../src/mission-runner/playback.ts";
import type { Interpolation } from "../src/rendering/interpolation.ts";
import type {
  LogEntry,
  Mission,
  MissionFloor,
  MissionLight,
  MissionOutcome,
  Position,
  SimulationEvent,
  SimulationInput,
  SimulationState,
} from "../src/simulation/index.ts";
import type { StartedSound } from "../src/sound/types.ts";

const quickjsWasm = readFileSync(
  new URL(import.meta.resolve("quickjs-wasi/quickjs.wasm")),
);

const IDLE: SimulationInput = { x: 0, z: 0, jump: false, run: false };

function makeMission(
  options: {
    title?: string;
    backgroundSound?: string;
    light?: MissionLight;
    floor?: MissionFloor;
    definitions?: Record<string, unknown>;
    extraObjects?: Record<string, unknown>[];
  } = {},
): Mission {
  const result = readMission({
    formatVersion: 1,
    id: "11111111-1111-4111-8111-111111111111",
    title: options.title ?? "Playback test",
    description: "Mission for playback session tests.",
    goal: "Verify playback.",
    author: "tester",
    ...(options.backgroundSound
      ? { backgroundSound: options.backgroundSound }
      : {}),
    bounds: { minX: -10, minZ: -10, maxX: 10, maxZ: 10 },
    light: options.light ?? {
      surroundings: { color: "#5f7f9f", strength: 0.5 },
      main: {
        direction: { x: 12, y: -20, z: -6 },
        color: "#8fb4e0",
        strength: 0.9,
      },
    },
    floor: options.floor ?? { type: "metal-plate", tiles: [] },
    definitions: options.definitions ?? {},
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
      },
      ...(options.extraObjects ?? []),
    ],
  });
  if (!result.ok) {
    throw new Error(`Invalid test mission: ${result.errors.join("; ")}`);
  }
  return result.mission;
}

function makeLoadedMission(
  mission: Mission,
  overrides: Partial<
    Omit<LoadedMission<string, string, string>, "mission">
  > = {},
): LoadedMission<string, string, string> {
  return {
    mission,
    models: overrides.models ?? new Map([["android", "android-model"]]),
    sounds: overrides.sounds ?? new Map([["landing", "landing-sound"]]),
    ...(overrides.textures ? { textures: overrides.textures } : {}),
    ...(overrides.warnings ? { warnings: overrides.warnings } : {}),
    ...(overrides.loadLog ? { loadLog: overrides.loadLog } : {}),
    ...(overrides.failedSounds ? { failedSounds: overrides.failedSounds } : {}),
  };
}

interface DrawCall {
  readonly state: SimulationState;
  readonly interpolation: Interpolation | undefined;
  readonly events: readonly SimulationEvent[] | undefined;
}

function createFakeRendering() {
  const mounts: {
    state: SimulationState;
    models: ReadonlyMap<string, string>;
    options: PlaybackRenderingMountOptions<string> | undefined;
  }[] = [];
  const draws: DrawCall[] = [];
  let unmountCount = 0;
  let clip: string | null = null;

  const adapter: PlaybackRendering<string, string> = {
    mount(state, models, options) {
      mounts.push({ state, models, options });
      clip = "idle";
    },
    unmount() {
      unmountCount += 1;
      clip = null;
    },
    draw(state, interpolation, events) {
      draws.push({ state, interpolation, events });
    },
    get clip() {
      return clip;
    },
    toScreen(position: Position) {
      return { x: position.x * 10, y: position.z * 10 };
    },
  };

  return {
    adapter,
    mounts,
    draws,
    get unmountCount() {
      return unmountCount;
    },
  };
}

function createFakeSound() {
  const mounts: PlaybackSoundMountOptions<string>[] = [];
  const updates: {
    state: SimulationState;
    events: readonly SimulationEvent[];
  }[] = [];
  let createCount = 0;
  let unmountCount = 0;
  let muted = false;
  let started: readonly StartedSound[] = [];
  let active: readonly StartedSound[] = [];

  const adapter: PlaybackSound<string> = {
    get muted() {
      return muted;
    },
    get started() {
      return started;
    },
    get active() {
      return active;
    },
    mount(options) {
      mounts.push(options);
      started = [];
      active = [];
    },
    unmount() {
      unmountCount += 1;
      started = [];
      active = [];
    },
    update(state, events) {
      updates.push({ state, events });
    },
    toggleMute() {
      muted = !muted;
    },
  };

  function create(): PlaybackSound<string> {
    createCount += 1;
    return adapter;
  }

  return {
    create,
    adapter,
    mounts,
    updates,
    get createCount() {
      return createCount;
    },
    get unmountCount() {
      return unmountCount;
    },
    setActive(next: readonly StartedSound[]) {
      active = next;
    },
    setStarted(next: readonly StartedSound[]) {
      started = next;
    },
  };
}

function createFakeInputFactory() {
  let current: SimulationInput = IDLE;
  let enabled = true;
  let toggleMuteCallback: (() => void) | undefined;
  let onReadCallback: (() => void) | undefined;

  function create(onToggleMute: () => void): PlaybackInput {
    toggleMuteCallback = onToggleMute;
    return {
      read() {
        onReadCallback?.();
        return current;
      },
      setEnabled(next) {
        enabled = next;
      },
    };
  }

  return {
    create,
    get enabled() {
      return enabled;
    },
    setInput(next: SimulationInput) {
      current = next;
    },
    pressMute() {
      toggleMuteCallback?.();
    },
    onRead(fn: (() => void) | undefined) {
      onReadCallback = fn;
    },
  };
}

function createFakeScheduler() {
  let nextId = 1;
  let currentNow = 0;
  const pending = new Map<number, (timestamp: number) => void>();
  const cancelled: number[] = [];

  const adapter: FrameScheduler = {
    requestFrame(callback) {
      const id = nextId++;
      pending.set(id, callback);
      return id;
    },
    cancelFrame(id) {
      pending.delete(id);
      cancelled.push(id);
    },
    now() {
      return currentNow;
    },
  };

  return {
    adapter,
    pending,
    cancelled,
    setNow(ms: number) {
      currentNow = ms;
    },
    advanceNow(ms: number) {
      currentNow += ms;
    },
    runNextFrame(timestamp: number) {
      const first = pending.entries().next();
      if (first.done) throw new Error("No animation frame is scheduled");
      const [id, callback] = first.value;
      pending.delete(id);
      callback(timestamp);
    },
  };
}

function createFakeLogger(): {
  adapter: PlaybackLogger;
  warnings: string[];
  errors: string[];
} {
  const warnings: string[] = [];
  const errors: string[] = [];
  return {
    adapter: {
      warn(message) {
        warnings.push(message);
      },
      error(message) {
        errors.push(message);
      },
    },
    warnings,
    errors,
  };
}

function createDeferredWasmLoader() {
  const pending: ((wasm: Buffer) => void)[] = [];
  return {
    load: () =>
      new Promise<Buffer>((resolve) => {
        pending.push(resolve);
      }),
    resolve(index: number) {
      const resolver = pending[index];
      if (!resolver) throw new Error(`No deferred wasm load at index ${index}`);
      resolver(quickjsWasm);
    },
  };
}

const activeSessions: PlaybackSession<string, string>[] = [];

afterEach(() => {
  while (activeSessions.length > 0) {
    activeSessions.pop()!.stop();
  }
});

function createTestHarness(options?: {
  runner?: MissionRunner;
  onOutcome?: (
    mission: Mission,
    outcome: MissionOutcome,
    session: PlaybackSession<string, string>,
  ) => void;
}) {
  const runner = options?.runner ?? createMissionRunner({ wasm: quickjsWasm });
  const rendering = createFakeRendering();
  const sound = createFakeSound();
  const input = createFakeInputFactory();
  const scheduler = createFakeScheduler();
  const logger = createFakeLogger();
  const outcomes: { mission: Mission; outcome: MissionOutcome }[] = [];

  const session = createPlaybackSession<string, string>({
    runner,
    createRendering: () => rendering.adapter,
    createSound: sound.create,
    createInput: input.create,
    scheduler: scheduler.adapter,
    logger: logger.adapter,
    onOutcome(mission, outcome) {
      outcomes.push({ mission, outcome });
      options?.onOutcome?.(mission, outcome, session);
    },
  });
  activeSessions.push(session);

  return {
    session,
    runner,
    rendering,
    sound,
    input,
    scheduler,
    logger,
    outcomes,
  };
}

test("starts a Mission, mounts Rendering and Sound, and stops cleanly", async () => {
  const h = createTestHarness();
  expect(h.session.ready).toBe(false);
  expect(h.session.state).toBeNull();
  expect(h.session.seed).toBeNull();
  expect(h.session.clip).toBeNull();
  expect(h.input.enabled).toBe(false);
  expect(() => h.session.toScreen({ x: 0, y: 0, z: 0 })).toThrow(
    /No Mission is currently playing/,
  );

  const mission = makeMission({ backgroundSound: "station-hum" });
  const loaded = makeLoadedMission(mission);
  expect(await h.session.start(loaded, { seed: 42 })).toBe(true);

  expect(h.session.ready).toBe(true);
  expect(h.session.seed).toBe(42);
  expect(h.session.state?.step).toBe(0);
  expect(h.session.clip).toBe("idle");
  expect(h.session.toScreen({ x: 2, y: 0, z: 3 })).toEqual({ x: 20, y: 30 });
  expect(h.rendering.mounts).toHaveLength(1);
  expect(h.rendering.mounts[0]!.models).toBe(loaded.models);
  expect(h.rendering.draws).toHaveLength(1);
  expect(h.rendering.draws[0]!.interpolation).toBeUndefined();
  expect(h.sound.createCount).toBe(1);
  expect(h.sound.mounts).toHaveLength(1);
  expect(h.sound.mounts[0]!.backgroundSound).toBe("station-hum");
  expect(h.sound.updates).toHaveLength(1);
  expect(h.input.enabled).toBe(true);
  expect(h.scheduler.pending.size).toBe(1);
  expect(h.outcomes).toEqual([{ mission, outcome: { status: "running" } }]);

  const unmountsBeforeStop = h.sound.unmountCount;
  h.session.stop();
  expect(h.session.ready).toBe(false);
  expect(h.session.state).toBeNull();
  expect(h.session.seed).toBeNull();
  expect(h.session.clip).toBeNull();
  expect(h.session.log).toEqual([]);
  expect(h.rendering.unmountCount).toBe(1);
  expect(h.sound.unmountCount).toBe(unmountsBeforeStop + 1);
  expect(h.scheduler.pending.size).toBe(0);
  expect(h.scheduler.cancelled).toHaveLength(1);
  expect(h.input.enabled).toBe(false);
});

test("blocking input disables KeyboardInput during play without affecting idle state", async () => {
  const h = createTestHarness();
  await h.session.start(makeLoadedMission(makeMission()), { seed: 1 });
  expect(h.input.enabled).toBe(true);

  h.session.setInputBlocked(true);
  expect(h.input.enabled).toBe(false);

  h.session.setInputBlocked(false);
  expect(h.input.enabled).toBe(true);
});

test("tracks interpolation previousState across sub-step frames and forwards Simulation Events", async () => {
  const h = createTestHarness();
  await h.session.start(makeLoadedMission(makeMission()), { seed: 1 });

  const STEP_MS = 1000 / 60;
  h.input.setInput({ x: 1, z: 0, jump: false, run: false });

  // First animation frame establishes baseline timestamp (0 steps due).
  h.scheduler.runNextFrame(1000);
  expect(h.session.state?.step).toBe(0);

  // Advance by 1 full step: step 0 -> step 1.
  h.scheduler.runNextFrame(1000 + STEP_MS + 0.05);
  expect(h.session.state?.step).toBe(1);
  const drawAtStep1 = h.rendering.draws.at(-1)!;
  expect(drawAtStep1.state.step).toBe(1);
  expect(drawAtStep1.interpolation?.previous.step).toBe(0);
  expect(drawAtStep1.interpolation?.alpha).toBeCloseTo(0, 1);

  // Advance by half a step (120 Hz sub-step frame): step stays 1, previous stays step 0, alpha ~ 0.5.
  h.scheduler.runNextFrame(1000 + 1.5 * STEP_MS);
  expect(h.session.state?.step).toBe(1);
  const midStepDraw = h.rendering.draws.at(-1)!;
  expect(midStepDraw.state.step).toBe(1);
  expect(midStepDraw.interpolation?.previous.step).toBe(0);
  expect(midStepDraw.interpolation?.alpha).toBeCloseTo(0.5, 1);

  // Jump and land across frames: landing event reaches both Rendering and Sound once.
  h.input.setInput({ x: 0, z: 0, jump: true, run: false });
  h.scheduler.runNextFrame(1000 + 2.5 * STEP_MS);
  h.input.setInput(IDLE);
  let time = 1000 + 2.5 * STEP_MS;
  for (let i = 0; i < 40; i++) {
    time += STEP_MS;
    h.scheduler.runNextFrame(time);
  }
  const landingDraws = h.rendering.draws.filter((d) =>
    d.events?.some((e) => e.type === "landing"),
  );
  const landingSoundUpdates = h.sound.updates.filter((u) =>
    u.events.some((e) => e.type === "landing"),
  );
  expect(landingDraws).toHaveLength(1);
  expect(landingSoundUpdates).toHaveLength(1);
});

test("cuts off step catch-up once MAX_FRAME_STEP_MS is reached, while still running at least one step and drawing", async () => {
  const h = createTestHarness();
  await h.session.start(makeLoadedMission(makeMission()), { seed: 1 });

  h.scheduler.setNow(500);
  h.scheduler.runNextFrame(1000);
  expect(h.session.state?.step).toBe(0);

  // Each Simulation Step takes 60 ms: 250 ms delta asks for 15 steps; after 2 steps (120 ms >= 100 ms), catch-up stops.
  h.input.onRead(() => h.scheduler.advanceNow(60));
  const drawsBefore = h.rendering.draws.length;
  h.scheduler.runNextFrame(1250);
  expect(h.session.state?.step).toBe(2);
  expect(h.rendering.draws.length).toBe(drawsBefore + 1);
  expect(h.scheduler.pending.size).toBe(1);

  // Even when a single step takes more than 100 ms, at least one step still runs per frame.
  h.input.onRead(() => h.scheduler.advanceNow(150));
  h.scheduler.runNextFrame(1500);
  expect(h.session.state?.step).toBe(3);
  h.input.onRead(undefined);
});

test("pause freezes Simulation Steps while keeping draws alive, and advance steps deterministically", async () => {
  const h = createTestHarness();
  expect(() => h.session.advance(1)).toThrow(/No Mission is currently playing/);

  await h.session.start(makeLoadedMission(makeMission()), { seed: 1 });
  h.session.setPaused(true);
  h.input.setInput({ x: 1, z: 0, jump: false, run: false });

  const drawsBeforePauseFrames = h.rendering.draws.length;
  h.scheduler.runNextFrame(1000);
  h.scheduler.runNextFrame(1500);
  expect(h.session.state?.step).toBe(0);
  expect(h.rendering.draws.length).toBe(drawsBeforePauseFrames + 2);

  // advance(0) draws and updates Sound without stepping.
  const soundUpdatesBefore = h.sound.updates.length;
  h.session.advance(0);
  expect(h.session.state?.step).toBe(0);
  expect(h.rendering.draws.length).toBe(drawsBeforePauseFrames + 3);
  expect(h.sound.updates.length).toBe(soundUpdatesBefore + 1);

  // advance(10) runs 10 steps and draws with undefined interpolation.
  h.session.advance(10);
  expect(h.session.state?.step).toBe(10);
  expect(h.session.state?.android.position.x).toBeGreaterThan(0);
  expect(h.rendering.draws.at(-1)!.interpolation).toBeUndefined();

  // Resuming after a long pause does not catch up the paused interval.
  h.session.setPaused(false);
  h.scheduler.runNextFrame(1500 + 1000 / 60 + 0.05);
  expect(h.session.state?.step).toBe(11);
});

test("reuses one Sound instance via mount and unmount across restart and across Missions", async () => {
  const h = createTestHarness();
  const loaded = makeLoadedMission(
    makeMission({ backgroundSound: "station-hum" }),
  );
  await h.session.start(loaded, { seed: 100 });

  h.sound.setActive([{ name: "siren", loop: true, object: "beacon-1" }]);
  h.sound.setStarted([{ name: "siren", loop: true, object: "beacon-1" }]);
  expect(h.session.activeSounds).toHaveLength(1);
  expect(h.session.startedSounds).toHaveLength(1);

  expect(h.session.muted).toBe(false);
  h.input.pressMute();
  expect(h.session.muted).toBe(true);

  const unmountsBeforeRestart = h.sound.unmountCount;
  await h.session.restart();
  expect(h.sound.createCount).toBe(1);
  expect(h.sound.unmountCount).toBe(unmountsBeforeRestart + 1);
  expect(h.sound.mounts).toHaveLength(2);
  expect(h.session.muted).toBe(true);

  h.session.stop();
  expect(h.session.muted).toBe(true);
  expect(h.session.activeSounds).toEqual([]);
  expect(h.session.startedSounds).toEqual([]);

  await h.session.start(loaded, { seed: 200 });
  expect(h.sound.createCount).toBe(1);
  expect(h.sound.mounts).toHaveLength(3);
  expect(h.session.muted).toBe(true);
});

test("handles overlapping restarts and stop during an in-flight restart cleanly", async () => {
  const wasm = createDeferredWasmLoader();
  const runner = createMissionRunner({ wasm: wasm.load });
  const h = createTestHarness({ runner });
  const loaded = makeLoadedMission(makeMission());

  expect(await h.session.restart()).toBe(false);

  const initialStart = h.session.start(loaded, { seed: 100 });
  wasm.resolve(0);
  expect(await initialStart).toBe(true);

  // Trigger two overlapping restarts before WASM resolves.
  const unmountsBefore = h.sound.unmountCount;
  const firstRestart = h.session.restart();
  expect(h.session.ready).toBe(false);
  expect(h.sound.unmountCount).toBe(unmountsBefore + 1);
  expect(h.session.activeSounds).toEqual([]);
  expect(h.input.enabled).toBe(false);
  expect(h.scheduler.pending.size).toBe(0);

  const secondRestart = h.session.restart();
  const mountsBefore = h.rendering.mounts.length;
  const soundMountsBefore = h.sound.mounts.length;

  // Superseded restart resolves first: returns false without mounting Rendering or Sound.
  wasm.resolve(1);
  expect(await firstRestart).toBe(false);
  expect(h.session.ready).toBe(false);
  expect(h.rendering.mounts.length).toBe(mountsBefore);
  expect(h.sound.mounts.length).toBe(soundMountsBefore);

  // Winning restart resolves: returns true with a fresh seed.
  wasm.resolve(2);
  expect(await secondRestart).toBe(true);
  expect(h.session.ready).toBe(true);
  expect(h.session.seed).not.toBe(100);
  expect(h.input.enabled).toBe(true);
  expect(h.rendering.mounts.length).toBe(mountsBefore + 1);
  expect(h.sound.mounts).toHaveLength(2);

  // Stopping during an in-flight restart cancels it cleanly.
  const cancelledRestart = h.session.restart();
  h.session.stop();
  wasm.resolve(3);
  expect(await cancelledRestart).toBe(false);
  expect(h.session.ready).toBe(false);
  expect(h.sound.mounts).toHaveLength(2);
});

test("cleans up cleanly if starting an invalid Mission throws while another Mission is active", async () => {
  const h = createTestHarness();
  const validMission = makeMission();
  const invalidMission: Mission = { ...validMission, objects: [] };

  await h.session.start(makeLoadedMission(validMission), { seed: 1 });
  expect(h.session.ready).toBe(true);

  await expect(
    h.session.start(makeLoadedMission(invalidMission), { seed: 2 }),
  ).rejects.toThrow(/android/i);

  expect(h.session.ready).toBe(false);
  expect(h.session.state).toBeNull();
  expect(h.session.seed).toBeNull();
  expect(h.input.enabled).toBe(false);
  expect(h.scheduler.pending.size).toBe(0);

  // Recovering with a valid Mission works cleanly.
  expect(
    await h.session.start(makeLoadedMission(validMission), { seed: 3 }),
  ).toBe(true);
  expect(h.session.ready).toBe(true);
  expect(h.session.seed).toBe(3);
});

test("formats and logs Mission warnings and Object Code errors without duplicating load logs", async () => {
  const h = createTestHarness();
  const mission = makeMission({
    definitions: {
      buggy: {
        name: "Buggy",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "const broken = missingStartRef;",
          "on(MISSION_STARTED, () => {",
          "  stillBroken();",
          "});",
        ],
      },
      stepper: {
        name: "Stepper",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: ["on(MISSION_STARTED, () => {", "  missingStepRef();", "});"],
      },
    },
    extraObjects: [
      { id: "bug-1", definition: "buggy", position: { x: 1, y: 0, z: 0 } },
      { id: "step-1", definition: "stepper", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  const warnings: LogEntry[] = [
    {
      step: 0,
      kind: "warning",
      text: "Unknown property",
      object: "bug-1",
      definition: "buggy",
    },
    { step: 0, kind: "warning", text: "Plain warning" },
  ];
  const loadError: LogEntry = {
    step: 0,
    kind: "error",
    text: "Failed to load model already logged during loading",
  };

  await h.session.start(
    makeLoadedMission(mission, {
      warnings,
      loadLog: [...warnings, loadError],
    }),
    { seed: 7 },
  );

  expect(h.logger.warnings).toEqual([
    "Mission warning (bug-1 (buggy)): Unknown property",
    "Plain warning",
  ]);
  expect(
    h.logger.errors.some((msg) =>
      msg.includes("already logged during loading"),
    ),
  ).toBe(false);
  expect(
    h.logger.errors.some(
      (msg) =>
        msg.includes("Object Code error (bug-1 (buggy), line 1):") &&
        msg.includes("missingStartRef"),
    ),
  ).toBe(true);
  expect(
    h.session.log.some((entry) =>
      entry.text.includes("already logged during loading"),
    ),
  ).toBe(true);

  h.session.advance(1);
  expect(
    h.logger.errors.some(
      (msg) =>
        msg.includes("Object Code error (step-1 (stepper), line 2):") &&
        msg.includes("missingStepRef"),
    ),
  ).toBe(true);
});

test("captures Sound runtime logs and ignores stale callbacks after restart", async () => {
  const h = createTestHarness();
  await h.session.start(makeLoadedMission(makeMission()), { seed: 1 });

  const firstSoundOnLog = h.sound.mounts[0]!.onLog;
  firstSoundOnLog({ step: 1, kind: "error", text: 'Missing sound Asset "x"' });
  expect(h.session.log.some((e) => e.text === 'Missing sound Asset "x"')).toBe(
    true,
  );

  await h.session.restart();
  firstSoundOnLog({ step: 1, kind: "error", text: "Stale sound error" });
  expect(h.session.log.some((e) => e.text === "Stale sound error")).toBe(false);
});

test("notifies once when a Mission solves during the frame loop, disables input, and recovers on restart", async () => {
  const h = createTestHarness();
  const solvableMission = makeMission({
    title: "Solvable",
    definitions: {
      goal: {
        name: "Goal",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, async () => {",
          "  await wait(0.05);",
          "  mission.solve();",
          "});",
        ],
      },
    },
    extraObjects: [
      { id: "goal-1", definition: "goal", position: { x: 2, y: 0, z: 0 } },
    ],
  });

  await h.session.start(makeLoadedMission(solvableMission), { seed: 1 });
  expect(h.outcomes).toEqual([
    { mission: solvableMission, outcome: { status: "running" } },
  ]);

  const STEP_MS = 1000 / 60;
  h.scheduler.runNextFrame(1000);
  h.scheduler.runNextFrame(1000 + 10 * STEP_MS);
  expect(h.session.state?.outcome).toEqual({ status: "solved" });
  expect(h.session.state?.step).toBe(4);
  expect(h.rendering.draws.at(-1)!.interpolation).toBeUndefined();
  expect(h.input.enabled).toBe(false);
  expect(h.outcomes).toEqual([
    { mission: solvableMission, outcome: { status: "running" } },
    { mission: solvableMission, outcome: { status: "solved" } },
  ]);

  // Subsequent frames keep drawing without stepping or re-notifying.
  const drawsBefore = h.rendering.draws.length;
  h.scheduler.runNextFrame(1000 + 20 * STEP_MS);
  expect(h.session.state?.step).toBe(4);
  expect(h.rendering.draws.length).toBe(drawsBefore + 1);
  expect(h.outcomes).toHaveLength(2);

  await h.session.restart();
  expect(h.session.state?.outcome).toEqual({ status: "running" });
  expect(h.input.enabled).toBe(true);
  expect(h.outcomes.at(-1)).toEqual({
    mission: solvableMission,
    outcome: { status: "running" },
  });
});

test("notifies once when a Mission fails during advance and stands still on further advances", async () => {
  const h = createTestHarness();
  const failableMission = makeMission({
    title: "Failable",
    definitions: {
      trap: {
        name: "Trap",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          '  mission.fail("Tripped alarm");',
          "});",
        ],
      },
    },
    extraObjects: [
      { id: "trap-1", definition: "trap", position: { x: 1, y: 0, z: 0 } },
    ],
  });

  await h.session.start(makeLoadedMission(failableMission), { seed: 2 });
  h.session.setPaused(true);
  h.session.advance(10);
  expect(h.session.state?.step).toBe(1);
  expect(h.session.state?.outcome).toEqual({
    status: "failed",
    reason: "Tripped alarm",
  });
  expect(h.input.enabled).toBe(false);
  expect(h.outcomes).toEqual([
    { mission: failableMission, outcome: { status: "running" } },
    {
      mission: failableMission,
      outcome: { status: "failed", reason: "Tripped alarm" },
    },
  ]);

  h.session.advance(5);
  expect(h.session.state?.step).toBe(1);
  expect(h.outcomes).toHaveLength(2);
});

test("notifies immediately and keeps input disabled when a Mission finishes at step 0", async () => {
  const h = createTestHarness();
  const instantSolveMission = makeMission({
    title: "Instant",
    definitions: {
      instant: {
        name: "Instant",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: ["mission.solve();"],
      },
    },
    extraObjects: [
      { id: "i-1", definition: "instant", position: { x: 1, y: 0, z: 0 } },
    ],
  });

  await h.session.start(makeLoadedMission(instantSolveMission), { seed: 3 });
  expect(h.session.state?.step).toBe(0);
  expect(h.session.state?.outcome).toEqual({ status: "solved" });
  expect(h.input.enabled).toBe(false);
  expect(h.outcomes).toEqual([
    { mission: instantSolveMission, outcome: { status: "solved" } },
  ]);

  h.scheduler.runNextFrame(2000);
  expect(h.session.state?.step).toBe(0);
  expect(h.outcomes).toHaveLength(1);
});

test("stopping synchronously inside onOutcome leaves no stray animation frame scheduled", async () => {
  const h = createTestHarness({
    onOutcome(_mission, outcome, session) {
      if (outcome.status !== "running") session.stop();
    },
  });
  const solvableMission = makeMission({
    definitions: {
      goal: {
        name: "Goal",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: ["on(MISSION_STARTED, () => { mission.solve(); });"],
      },
    },
    extraObjects: [
      { id: "goal-1", definition: "goal", position: { x: 1, y: 0, z: 0 } },
    ],
  });

  await h.session.start(makeLoadedMission(solvableMission), { seed: 1 });
  const STEP_MS = 1000 / 60;
  h.scheduler.runNextFrame(1000);
  h.scheduler.runNextFrame(1000 + STEP_MS + 0.1);

  expect(h.session.ready).toBe(false);
  expect(h.scheduler.pending.size).toBe(0);
});

test("mounts each Mission's floor, light, textures and backgroundSound across Mission switches", async () => {
  const h = createTestHarness();
  const warmLight: MissionLight = {
    surroundings: { color: "#ffbb88", strength: 1.1 },
    main: {
      direction: { x: -2, y: -3, z: 1 },
      color: "#fff4dd",
      strength: 1.5,
    },
  };
  const missionA = makeMission({
    title: "Warm hall",
    backgroundSound: "station-hum",
    light: warmLight,
    floor: {
      type: "carpet",
      tiles: [{ x: 0, z: 0, type: "grating", rotation: 90 }],
    },
  });
  const missionB = makeMission({
    title: "Silent deck",
    floor: { type: "metal-plate", tiles: [] },
  });
  const texturesA = new Map([
    ["floor-carpet", "carpet-tex"],
    ["floor-grating", "grating-tex"],
  ]);
  const texturesB = new Map([["floor-metal-plate", "metal-tex"]]);

  await h.session.start(makeLoadedMission(missionA, { textures: texturesA }), {
    seed: 1,
  });
  expect(h.rendering.mounts.at(-1)?.options).toEqual({
    floor: missionA.floor,
    light: warmLight,
    textures: texturesA,
  });
  expect(h.sound.mounts.at(-1)?.backgroundSound).toBe("station-hum");

  await h.session.start(makeLoadedMission(missionB, { textures: texturesB }), {
    seed: 2,
  });
  expect(h.rendering.mounts.at(-1)?.options).toEqual({
    floor: missionB.floor,
    light: missionB.light,
    textures: texturesB,
  });
  expect(h.sound.mounts.at(-1)?.backgroundSound).toBeUndefined();
});
