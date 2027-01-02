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
  type PlaybackSession,
  type PlaybackSound,
  type PlaybackSoundOptions,
} from "../src/mission-runner/playback.ts";
import type { Interpolation } from "../src/rendering/interpolation.ts";
import type {
  LogEntry,
  Mission,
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
  overrides: Partial<Omit<LoadedMission<string, string>, "mission">> = {},
): LoadedMission<string, string> {
  return {
    mission,
    models: overrides.models ?? new Map([["android", "android-model"]]),
    sounds: overrides.sounds ?? new Map([["landing", "landing-sound"]]),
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
  }[] = [];
  const draws: DrawCall[] = [];
  let unmountCount = 0;
  let clip: string | null = "idle";

  const adapter: PlaybackRendering<string> = {
    mount(state, models) {
      mounts.push({ state, models });
    },
    unmount() {
      unmountCount += 1;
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
    setClip(next: string | null) {
      clip = next;
    },
  };
}

interface FakeSoundInstance {
  readonly options: PlaybackSoundOptions<string>;
  readonly adapter: PlaybackSound;
  readonly updates: {
    state: SimulationState;
    events: readonly SimulationEvent[];
  }[];
  readonly disposed: boolean;
  unlock(): void;
  setActive(active: readonly StartedSound[]): void;
  setStarted(started: readonly StartedSound[]): void;
}

function createFakeSoundFactory() {
  const instances: FakeSoundInstance[] = [];

  function create(options: PlaybackSoundOptions<string>): PlaybackSound {
    let muted = options.muted;
    let unlocked = options.unlocked;
    let disposed = false;
    let started: readonly StartedSound[] = [];
    let active: readonly StartedSound[] = [];
    const updates: {
      state: SimulationState;
      events: readonly SimulationEvent[];
    }[] = [];

    const adapter: PlaybackSound = {
      get muted() {
        return muted;
      },
      get unlocked() {
        return unlocked;
      },
      get started() {
        return started;
      },
      get active() {
        return active;
      },
      update(state, events) {
        updates.push({ state, events });
      },
      toggleMute() {
        muted = !muted;
      },
      dispose() {
        disposed = true;
      },
    };

    instances.push({
      options,
      adapter,
      updates,
      get disposed() {
        return disposed;
      },
      unlock() {
        unlocked = true;
      },
      setActive(next) {
        active = next;
      },
      setStarted(next) {
        started = next;
      },
    });
    return adapter;
  }

  return { create, instances };
}

function createFakeInputFactory() {
  let current: SimulationInput = IDLE;
  let enabled = true;
  const enabledHistory: boolean[] = [];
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
        enabledHistory.push(next);
      },
    };
  }

  return {
    create,
    get enabled() {
      return enabled;
    },
    enabledHistory,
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

const activeSessions: PlaybackSession<string, string>[] = [];

afterEach(() => {
  while (activeSessions.length > 0) {
    activeSessions.pop()!.stop();
  }
});

function createTestHarness(options?: {
  runner?: MissionRunner;
  onOutcome?: (mission: Mission, outcome: MissionOutcome) => void;
}) {
  const runner = options?.runner ?? createMissionRunner({ wasm: quickjsWasm });
  const rendering = createFakeRendering();
  let renderingCreateCount = 0;
  const sounds = createFakeSoundFactory();
  const input = createFakeInputFactory();
  const scheduler = createFakeScheduler();
  const logger = createFakeLogger();
  const outcomes: { mission: Mission; outcome: MissionOutcome }[] = [];

  const session = createPlaybackSession<string, string>({
    runner,
    createRendering() {
      renderingCreateCount += 1;
      return rendering.adapter;
    },
    createSound: sounds.create,
    createInput: input.create,
    scheduler: scheduler.adapter,
    logger: logger.adapter,
    onOutcome(mission, outcome) {
      outcomes.push({ mission, outcome });
      options?.onOutcome?.(mission, outcome);
    },
  });
  activeSessions.push(session);

  return {
    session,
    runner,
    rendering,
    get renderingCreateCount() {
      return renderingCreateCount;
    },
    sounds,
    input,
    scheduler,
    logger,
    outcomes,
  };
}

test("starts, mounts Rendering and Sound, manages KeyboardInput enablement, and stops cleanly", async () => {
  const h = createTestHarness();
  expect(h.session.ready).toBe(false);
  expect(h.session.state).toBeNull();
  expect(h.session.seed).toBeNull();
  expect(h.session.clip).toBeNull();
  expect(h.input.enabled).toBe(false);
  expect(h.renderingCreateCount).toBe(0);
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
  expect(h.renderingCreateCount).toBe(1);
  expect(h.rendering.mounts).toHaveLength(1);
  expect(h.rendering.mounts[0]!.models).toBe(loaded.models);
  expect(h.rendering.draws).toHaveLength(1);
  expect(h.rendering.draws[0]!.interpolation).toBeUndefined();
  expect(h.sounds.instances).toHaveLength(1);
  expect(h.sounds.instances[0]!.options.backgroundSound).toBe("station-hum");
  expect(h.sounds.instances[0]!.updates).toHaveLength(1);
  expect(h.input.enabled).toBe(true);
  expect(h.scheduler.pending.size).toBe(1);
  expect(h.outcomes).toEqual([{ mission, outcome: { status: "running" } }]);

  // Blocking input (for example while Credits dialog is open) disables KeyboardInput until unblocked.
  h.session.setInputBlocked(true);
  expect(h.input.enabled).toBe(false);
  h.session.setInputBlocked(false);
  expect(h.input.enabled).toBe(true);

  // Stopping cancels the frame loop, unmounts Rendering, disposes Sound, and disables input.
  h.session.stop();
  expect(h.session.ready).toBe(false);
  expect(h.session.state).toBeNull();
  expect(h.session.seed).toBeNull();
  expect(h.session.log).toEqual([]);
  expect(h.rendering.unmountCount).toBe(1);
  expect(h.sounds.instances[0]!.disposed).toBe(true);
  expect(h.scheduler.pending.size).toBe(0);
  expect(h.scheduler.cancelled).toHaveLength(1);
  expect(h.input.enabled).toBe(false);
});

test("tracks interpolation previousState across sub-step frames and forwards Simulation Events", async () => {
  const h = createTestHarness();
  const mission = makeMission();
  await h.session.start(makeLoadedMission(mission), { seed: 1 });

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
  const landingSoundUpdates = h.sounds.instances[0]!.updates.filter((u) =>
    u.events.some((e) => e.type === "landing"),
  );
  expect(landingDraws).toHaveLength(1);
  expect(landingSoundUpdates).toHaveLength(1);
});

test("cuts off step catch-up once MAX_FRAME_STEP_MS is reached, while still running at least one step and drawing", async () => {
  const h = createTestHarness();
  await h.session.start(makeLoadedMission(makeMission()), { seed: 1 });

  // Baseline frame.
  h.scheduler.setNow(500);
  h.scheduler.runNextFrame(1000);
  expect(h.session.state?.step).toBe(0);

  // Simulate each Simulation Step taking 60 ms of wall-clock time.
  // A 250 ms frame delta asks for 15 steps; after 2 steps (120 ms >= 100 ms), catch-up stops.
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
  expect(h.session.paused).toBe(true);
  h.input.setInput({ x: 1, z: 0, jump: false, run: false });

  // Frames while paused still draw without advancing Simulation Steps.
  const drawsBeforePauseFrames = h.rendering.draws.length;
  h.scheduler.runNextFrame(1000);
  h.scheduler.runNextFrame(1500);
  expect(h.session.state?.step).toBe(0);
  expect(h.rendering.draws.length).toBe(drawsBeforePauseFrames + 2);

  // advance(0) draws and updates Sound without stepping.
  const soundUpdatesBefore = h.sounds.instances[0]!.updates.length;
  h.session.advance(0);
  expect(h.session.state?.step).toBe(0);
  expect(h.rendering.draws.length).toBe(drawsBeforePauseFrames + 3);
  expect(h.sounds.instances[0]!.updates.length).toBe(soundUpdatesBefore + 1);

  // advance(10) runs 10 steps and draws with undefined interpolation.
  h.session.advance(10);
  expect(h.session.state?.step).toBe(10);
  expect(h.session.state?.android.position.x).toBeGreaterThan(0);
  expect(h.rendering.draws.at(-1)!.interpolation).toBeUndefined();

  // Resuming after a long pause does not catch up the paused interval.
  h.session.setPaused(false);
  expect(h.session.paused).toBe(false);
  h.scheduler.runNextFrame(1500 + 1000 / 60 + 0.05);
  expect(h.session.state?.step).toBe(11);
});

test("persists muted and unlocked Sound state across restart and new Missions, and handles overlapping restarts cleanly", async () => {
  const pendingWasm: ((wasm: Buffer) => void)[] = [];
  const runner = createMissionRunner({
    wasm: () =>
      new Promise<Buffer>((resolve) => {
        pendingWasm.push(resolve);
      }),
  });
  const h = createTestHarness({ runner });
  const mission = makeMission({ backgroundSound: "station-hum" });
  const loaded = makeLoadedMission(mission);

  // Restart before any Mission has started returns false.
  expect(await h.session.restart()).toBe(false);

  const initialStart = h.session.start(loaded, { seed: 100 });
  pendingWasm[0]!(quickjsWasm);
  expect(await initialStart).toBe(true);

  const firstSound = h.sounds.instances[0]!;
  firstSound.unlock();
  firstSound.setActive([{ name: "siren", loop: true, object: "beacon-1" }]);
  firstSound.setStarted([{ name: "siren", loop: true, object: "beacon-1" }]);
  expect(h.session.activeSounds).toHaveLength(1);
  expect(h.session.startedSounds).toHaveLength(1);

  // Toggle mute through KeyboardInput's callback.
  expect(h.session.muted).toBe(false);
  h.input.pressMute();
  expect(h.session.muted).toBe(true);

  // Trigger two overlapping restarts before WASM resolves.
  const firstRestart = h.session.restart();
  expect(h.session.ready).toBe(false);
  expect(firstSound.disposed).toBe(true);
  expect(h.session.activeSounds).toEqual([]);
  expect(h.session.muted).toBe(true);
  expect(h.input.enabled).toBe(false);
  expect(h.scheduler.pending.size).toBe(0);

  const secondRestart = h.session.restart();
  const mountsBefore = h.rendering.mounts.length;
  const soundsBefore = h.sounds.instances.length;

  // Superseded restart resolves first: returns false without mounting Rendering or creating Sound.
  pendingWasm[1]!(quickjsWasm);
  expect(await firstRestart).toBe(false);
  expect(h.session.ready).toBe(false);
  expect(h.rendering.mounts.length).toBe(mountsBefore);
  expect(h.sounds.instances.length).toBe(soundsBefore);

  // Winning restart resolves: returns true, creates Sound with persisted muted & unlocked, new seed.
  pendingWasm[2]!(quickjsWasm);
  expect(await secondRestart).toBe(true);
  expect(h.session.ready).toBe(true);
  expect(h.session.seed).not.toBe(100);
  expect(h.input.enabled).toBe(true);
  expect(h.rendering.mounts.length).toBe(mountsBefore + 1);
  expect(h.sounds.instances).toHaveLength(2);
  expect(h.sounds.instances[1]!.options.muted).toBe(true);
  expect(h.sounds.instances[1]!.options.unlocked).toBe(true);

  // Stopping during an in-flight restart cancels it cleanly.
  const cancelledRestart = h.session.restart();
  h.session.stop();
  pendingWasm[3]!(quickjsWasm);
  expect(await cancelledRestart).toBe(false);
  expect(h.session.ready).toBe(false);
  expect(h.sounds.instances).toHaveLength(2);

  // Persisted mute survives stop + starting another Mission.
  const nextStart = h.session.start(loaded, { seed: 200 });
  pendingWasm[4]!(quickjsWasm);
  expect(await nextStart).toBe(true);
  expect(h.session.muted).toBe(true);
  expect(h.sounds.instances[2]!.options.muted).toBe(true);
  expect(h.sounds.instances[2]!.options.unlocked).toBe(true);
});

test("formats and logs Mission warnings and Object Code errors without duplicating load logs, and records Sound runtime logs", async () => {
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

  // Warnings were formatted and logged, while loadError in loadLog was NOT re-logged.
  expect(h.logger.warnings).toEqual([
    "Mission warning (bug-1 (buggy)): Unknown property",
    "Plain warning",
  ]);
  expect(
    h.logger.errors.some((msg) =>
      msg.includes("already logged during loading"),
    ),
  ).toBe(false);
  // Step 0 Object Code error was formatted with object, definition, and line.
  expect(
    h.logger.errors.some(
      (msg) =>
        msg.includes("Object Code error (bug-1 (buggy), line 1):") &&
        msg.includes("missingStartRef"),
    ),
  ).toBe(true);
  // Full log still includes loadError.
  expect(
    h.session.log.some((entry) =>
      entry.text.includes("already logged during loading"),
    ),
  ).toBe(true);

  // Step 1 Object Code error is formatted and logged.
  h.session.advance(1);
  expect(
    h.logger.errors.some(
      (msg) =>
        msg.includes("Object Code error (step-1 (stepper), line 2):") &&
        msg.includes("missingStepRef"),
    ),
  ).toBe(true);

  // Runtime Sound log entries appear in session.log, and stale Sound callbacks are ignored after restart.
  const firstSoundOnLog = h.sounds.instances[0]!.options.onLog;
  firstSoundOnLog({ step: 1, kind: "error", text: 'Missing sound Asset "x"' });
  expect(h.session.log.some((e) => e.text === 'Missing sound Asset "x"')).toBe(
    true,
  );

  await h.session.restart();
  firstSoundOnLog({ step: 1, kind: "error", text: "Stale sound error" });
  expect(h.session.log.some((e) => e.text === "Stale sound error")).toBe(false);
});

test("notifies once on solved or failed outcomes, disables KeyboardInput, and handles step-0 outcomes", async () => {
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

  // Run via animation frames until solved (wait(0.05) = 3 steps -> resumes on step 4).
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

  // Restarting from result returns to running and re-enables input.
  await h.session.restart();
  expect(h.session.state?.outcome).toEqual({ status: "running" });
  expect(h.input.enabled).toBe(true);
  expect(h.outcomes.at(-1)).toEqual({
    mission: solvableMission,
    outcome: { status: "running" },
  });

  // Failed outcome via advance() stops at the failing step and notifies once.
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

  h.outcomes.length = 0;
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

  // Further advance calls stand still and do not re-notify.
  h.session.advance(5);
  expect(h.session.state?.step).toBe(1);
  expect(h.outcomes).toHaveLength(2);

  // Mission that solves during step-0 initialization immediately notifies solved and keeps input disabled.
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

  h.outcomes.length = 0;
  h.session.setPaused(false);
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
