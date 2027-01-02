import { expect, test } from "vitest";
import type { AssetEntry } from "../src/asset-catalog/types.ts";
import type {
  LogEntry,
  ObjectState,
  Position,
  SimulationEvent,
  SimulationState,
} from "../src/simulation/index.ts";
import {
  createSoundController,
  type PositionalSoundHandle,
  type SoundBackend,
  type SoundGesture,
  type SoundLoadResult,
  type SoundOutput,
  type SoundPlaybackHandle,
} from "../src/sound/controller.ts";

interface RecordedOneShot {
  readonly sound: string;
  readonly position: Position;
}

interface RecordedBackground {
  readonly sound: string;
  stopped: boolean;
}

interface RecordedLasting {
  readonly sound: string;
  position: Position;
  readonly positions: Position[];
  stopped: boolean;
}

interface DeferredLoad {
  readonly url: string;
  readonly name: string;
  resolve(result: SoundLoadResult<string>): void;
}

interface FakeOutput {
  running: boolean;
  muted: boolean;
  listenerPosition: Position;
  readonly listenerPositions: Position[];
  readonly oneShots: RecordedOneShot[];
  readonly backgrounds: RecordedBackground[];
  readonly lastings: RecordedLasting[];
  suspendCount: number;
  resumeCount: number;
  closed: boolean;
}

function createFakeSoundBackend(options?: {
  initialRunning?: boolean;
  initialHidden?: boolean;
}) {
  let hidden = options?.initialHidden ?? false;
  let unlockListener: ((gesture: SoundGesture) => void) | undefined;
  let visibilityListener: ((hidden: boolean) => void) | undefined;
  let unlockListenCount = 0;
  let visibilityListenCount = 0;
  const outputs: FakeOutput[] = [];
  const loadRequests: DeferredLoad[] = [];
  const loggedErrors: string[] = [];

  const backend: SoundBackend<string> = {
    listenUnlock(onGesture) {
      unlockListenCount += 1;
      unlockListener = onGesture;
      return () => {
        if (unlockListener === onGesture) unlockListener = undefined;
      };
    },
    listenVisibility(onVisibilityChange) {
      visibilityListenCount += 1;
      visibilityListener = onVisibilityChange;
      return () => {
        if (visibilityListener === onVisibilityChange) {
          visibilityListener = undefined;
        }
      };
    },
    isHidden() {
      return hidden;
    },
    createOutput(muted, listenerPosition): SoundOutput<string> {
      const record: FakeOutput = {
        running: options?.initialRunning ?? true,
        muted,
        listenerPosition: { ...listenerPosition },
        listenerPositions: [{ ...listenerPosition }],
        oneShots: [],
        backgrounds: [],
        lastings: [],
        suspendCount: 0,
        resumeCount: 0,
        closed: false,
      };
      outputs.push(record);

      return {
        get running() {
          return record.running;
        },
        setMuted(next) {
          record.muted = next;
        },
        setListenerPosition(position) {
          record.listenerPosition = { ...position };
          record.listenerPositions.push({ ...position });
        },
        playOneShot(sound, position) {
          record.oneShots.push({ sound, position: { ...position } });
        },
        playBackground(sound): SoundPlaybackHandle {
          const bg: RecordedBackground = { sound, stopped: false };
          record.backgrounds.push(bg);
          return {
            stop() {
              bg.stopped = true;
            },
          };
        },
        playLasting(sound, position): PositionalSoundHandle {
          const lasting: RecordedLasting = {
            sound,
            position: { ...position },
            positions: [{ ...position }],
            stopped: false,
          };
          record.lastings.push(lasting);
          return {
            setPosition(next) {
              lasting.position = { ...next };
              lasting.positions.push({ ...next });
            },
            stop() {
              lasting.stopped = true;
            },
          };
        },
        suspend() {
          record.suspendCount += 1;
          record.running = false;
        },
        resume() {
          record.resumeCount += 1;
          record.running = true;
        },
        close() {
          record.closed = true;
          record.running = false;
        },
      };
    },
    loadSound(url, name) {
      return new Promise<SoundLoadResult<string>>((resolve) => {
        loadRequests.push({ url, name, resolve });
      });
    },
    logError(message) {
      loggedErrors.push(message);
    },
  };

  return {
    backend,
    outputs,
    loadRequests,
    loggedErrors,
    get unlockListenersActive() {
      return unlockListener !== undefined;
    },
    get visibilityListenersActive() {
      return visibilityListener !== undefined;
    },
    get unlockListenCount() {
      return unlockListenCount;
    },
    get visibilityListenCount() {
      return visibilityListenCount;
    },
    triggerGesture(gesture: SoundGesture) {
      unlockListener?.(gesture);
    },
    setHidden(next: boolean) {
      hidden = next;
      visibilityListener?.(next);
    },
  };
}

function makeObject(
  id: string,
  options: { position?: Position; sound?: string | null } = {},
): ObjectState {
  return {
    id,
    definition: "prop",
    name: id,
    tags: [],
    position: options.position ?? { x: 0, y: 0, z: 0 },
    rotation: 0,
    visible: true,
    sound: options.sound ?? null,
    parts: {},
    properties: {},
    available: {},
  };
}

function makeState(
  options: {
    step?: number;
    androidPosition?: Position;
    objects?: readonly ObjectState[];
  } = {},
): SimulationState {
  const androidPosition = options.androidPosition ?? { x: 0, y: 0, z: 0 };
  return {
    step: options.step ?? 0,
    bounds: { minX: -10, minZ: -10, maxX: 10, maxZ: 10 },
    outcome: { status: "running" },
    android: {
      id: "android-1",
      position: androidPosition,
      facing: { x: 0, z: 1 },
      movement: "standing",
      distance: 0,
    },
    objects: options.objects ?? [],
    randomState: 1,
    queue: [],
    movements: [],
    waits: [],
    routines: {},
    disabledObjects: [],
    removedObjects: [],
    nextWaitId: 1,
    nextRoutineId: 1,
  };
}

function makeCatalog(
  entries: readonly [string, AssetEntry["kind"], string][],
): ReadonlyMap<string, AssetEntry> {
  return new Map(
    entries.map(([name, kind, url]) => [name, { name, kind, url }]),
  );
}

test("stays quiet until unlocked by a non-shortcut gesture, then starts background sound once", () => {
  const fake = createFakeSoundBackend();
  const sound = createSoundController(fake.backend);
  sound.mount({
    sounds: new Map([
      ["station-hum", "buf:station-hum"],
      ["landing", "buf:landing"],
    ]),
    backgroundSound: "station-hum",
  });

  const events: SimulationEvent[] = [
    { type: "landing", position: { x: 1, y: 0, z: 2 } },
  ];
  sound.update(makeState({ step: 1 }), events);

  expect(sound.unlocked).toBe(false);
  expect(sound.started).toEqual([]);
  expect(sound.active).toEqual([]);
  expect(fake.outputs).toHaveLength(0);
  expect(fake.unlockListenersActive).toBe(true);

  // Shortcut keys and bare modifier keys must not unlock sound.
  const shortcuts: SoundGesture[] = [
    {
      type: "keydown",
      key: "Control",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
    },
    {
      type: "keydown",
      key: "Alt",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
    },
    {
      type: "keydown",
      key: "Meta",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
    },
    { type: "keydown", key: "m", ctrlKey: true, metaKey: false, altKey: false },
    { type: "keydown", key: "m", ctrlKey: false, metaKey: true, altKey: false },
    { type: "keydown", key: "m", ctrlKey: false, metaKey: false, altKey: true },
  ];
  for (const gesture of shortcuts) {
    fake.triggerGesture(gesture);
  }
  expect(sound.unlocked).toBe(false);
  expect(sound.started).toEqual([]);
  expect(fake.outputs).toHaveLength(0);

  // A non-shortcut gesture unlocks sound, starts background loop, and detaches unlock listeners.
  fake.triggerGesture({ type: "pointer" });
  expect(sound.unlocked).toBe(true);
  expect(fake.outputs).toHaveLength(1);
  expect(fake.unlockListenersActive).toBe(false);
  expect(sound.started).toEqual([{ name: "station-hum", loop: true }]);
  expect(sound.active).toEqual([{ name: "station-hum", loop: true }]);
  expect(fake.outputs[0]!.backgrounds).toEqual([
    { sound: "buf:station-hum", stopped: false },
  ]);

  // Further gestures do not create a second output or restart the background sound.
  fake.triggerGesture({
    type: "keydown",
    key: "ArrowRight",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
  });
  expect(fake.outputs).toHaveLength(1);
  expect(sound.started).toEqual([{ name: "station-hum", loop: true }]);
});

test("persists muted, unlocked, and output across unmount and mount with a different backgroundSound, until dispose", () => {
  const fake = createFakeSoundBackend();
  const sound = createSoundController(fake.backend);

  // Toggling mute before unlock carries into output creation.
  expect(sound.muted).toBe(false);
  sound.toggleMute();
  expect(sound.muted).toBe(true);

  sound.mount({
    sounds: new Map([["station-hum", "buf:hum-1"]]),
    backgroundSound: "station-hum",
  });
  fake.triggerGesture({ type: "pointer" });

  expect(fake.outputs).toHaveLength(1);
  const output = fake.outputs[0]!;
  expect(output.muted).toBe(true);
  expect(sound.unlocked).toBe(true);
  expect(sound.active).toEqual([{ name: "station-hum", loop: true }]);

  // Unmounting stops active background and clears started while keeping output, muted, and unlocked intact.
  sound.unmount();
  expect(output.backgrounds[0]!.stopped).toBe(true);
  expect(output.closed).toBe(false);
  expect(sound.started).toEqual([]);
  expect(sound.active).toEqual([]);
  expect(sound.muted).toBe(true);
  expect(sound.unlocked).toBe(true);
  expect(fake.visibilityListenersActive).toBe(true);

  // Mounting another Mission reuses the existing output, keeps muted/unlocked, and starts the new background immediately.
  sound.mount({
    sounds: new Map([["engine-room", "buf:hum-2"]]),
    backgroundSound: "engine-room",
  });
  expect(fake.outputs).toHaveLength(1);
  expect(sound.muted).toBe(true);
  expect(sound.unlocked).toBe(true);
  expect(sound.started).toEqual([{ name: "engine-room", loop: true }]);
  expect(sound.active).toEqual([{ name: "engine-room", loop: true }]);
  expect(output.backgrounds[1]).toEqual({ sound: "buf:hum-2", stopped: false });

  // Mounting directly over an active mount stops the previous background and resets started.
  sound.mount({
    sounds: new Map([["quiet-deck", "buf:hum-3"]]),
    backgroundSound: "quiet-deck",
  });
  expect(output.backgrounds[1]!.stopped).toBe(true);
  expect(sound.started).toEqual([{ name: "quiet-deck", loop: true }]);
  expect(sound.active).toEqual([{ name: "quiet-deck", loop: true }]);

  // Unmuting updates master mute on the existing output.
  sound.toggleMute();
  expect(sound.muted).toBe(false);
  expect(output.muted).toBe(false);

  // Disposing stops sounds, closes output, removes all listeners, and clears started/active.
  sound.dispose();
  expect(output.backgrounds[2]!.stopped).toBe(true);
  expect(output.closed).toBe(true);
  expect(sound.started).toEqual([]);
  expect(sound.active).toEqual([]);
  expect(fake.unlockListenersActive).toBe(false);
  expect(fake.visibilityListenersActive).toBe(false);

  // Operations after dispose are ignored.
  sound.mount({
    sounds: new Map([["station-hum", "buf:hum-1"]]),
    backgroundSound: "station-hum",
  });
  sound.toggleMute();
  expect(sound.started).toEqual([]);
  expect(sound.active).toEqual([]);
  expect(sound.muted).toBe(false);
});

test("plays landing and sound Simulation Events at their world positions and updates listener position", () => {
  const fake = createFakeSoundBackend();
  const sound = createSoundController(fake.backend);
  sound.mount({
    sounds: new Map([
      ["landing", "buf:landing"],
      ["click", "buf:click"],
    ]),
  });

  // Listener position recorded before unlock is passed when output is created.
  sound.update(
    makeState({ step: 1, androidPosition: { x: 4, y: 0, z: -2 } }),
    [],
  );
  fake.triggerGesture({ type: "pointer" });
  const output = fake.outputs[0]!;
  expect(output.listenerPosition).toEqual({ x: 4, y: 0, z: -2 });

  const events: SimulationEvent[] = [
    { type: "landing", position: { x: 5, y: 0, z: -2 } },
    {
      type: "sound",
      object: "switch-1",
      asset: "click",
      position: { x: -2.2, y: 0, z: -1.5 },
    },
  ];
  sound.update(
    makeState({ step: 2, androidPosition: { x: 5, y: 0, z: -2 } }),
    events,
  );

  expect(output.listenerPosition).toEqual({ x: 5, y: 0, z: -2 });
  expect(output.oneShots).toEqual([
    { sound: "buf:landing", position: { x: 5, y: 0, z: -2 } },
    { sound: "buf:click", position: { x: -2.2, y: 0, z: -1.5 } },
  ]);
  expect(sound.started).toEqual([
    { name: "landing", loop: false, position: { x: 5, y: 0, z: -2 } },
    {
      name: "click",
      loop: false,
      position: { x: -2.2, y: 0, z: -1.5 },
      object: "switch-1",
    },
  ]);

  // Missing landing sound stays silent without logging an error.
  sound.mount({ sounds: new Map() });
  sound.update(makeState({ step: 3 }), [
    { type: "landing", position: { x: 1, y: 0, z: 1 } },
  ]);
  expect(sound.started).toEqual([]);
  expect(fake.loggedErrors).toEqual([]);
});

test("starts, moves, switches, and stops lasting object sounds as SimulationState changes and on unmount", () => {
  const fake = createFakeSoundBackend();
  const sound = createSoundController(fake.backend);
  sound.mount({
    sounds: new Map([
      ["siren", "buf:siren"],
      ["alarm-high", "buf:alarm-high"],
    ]),
  });

  // Object sound present before unlock starts immediately once unlocked.
  sound.update(
    makeState({
      step: 1,
      objects: [
        makeObject("beacon-1", {
          position: { x: 2, y: 0, z: -1 },
          sound: "siren",
        }),
      ],
    }),
    [],
  );
  expect(sound.active).toEqual([]);

  fake.triggerGesture({ type: "pointer" });
  const output = fake.outputs[0]!;
  expect(output.lastings).toHaveLength(1);
  expect(sound.active).toEqual([
    {
      name: "siren",
      loop: true,
      position: { x: 2, y: 0, z: -1 },
      object: "beacon-1",
    },
  ]);

  // Moving the object updates panner position without restarting the sound.
  sound.update(
    makeState({
      step: 2,
      objects: [
        makeObject("beacon-1", {
          position: { x: 4, y: 0, z: -3 },
          sound: "siren",
        }),
      ],
    }),
    [],
  );
  expect(output.lastings).toHaveLength(1);
  expect(output.lastings[0]!.positions).toEqual([
    { x: 2, y: 0, z: -1 },
    { x: 4, y: 0, z: -3 },
  ]);
  expect(sound.active).toEqual([
    {
      name: "siren",
      loop: true,
      position: { x: 4, y: 0, z: -3 },
      object: "beacon-1",
    },
  ]);

  // Switching to another sound stops the old handle and starts the new one.
  sound.update(
    makeState({
      step: 3,
      objects: [
        makeObject("beacon-1", {
          position: { x: 4, y: 0, z: -3 },
          sound: "alarm-high",
        }),
      ],
    }),
    [],
  );
  expect(output.lastings[0]!.stopped).toBe(true);
  expect(output.lastings).toHaveLength(2);
  expect(output.lastings[1]!.stopped).toBe(false);
  expect(sound.active).toEqual([
    {
      name: "alarm-high",
      loop: true,
      position: { x: 4, y: 0, z: -3 },
      object: "beacon-1",
    },
  ]);

  // Clearing obj.sound to null stops it.
  sound.update(
    makeState({
      step: 4,
      objects: [makeObject("beacon-1", { sound: null })],
    }),
    [],
  );
  expect(output.lastings[1]!.stopped).toBe(true);
  expect(sound.active).toEqual([]);

  // Removing an object from state stops its lasting sound.
  sound.update(
    makeState({
      step: 5,
      objects: [
        makeObject("beacon-1", {
          position: { x: 1, y: 0, z: 1 },
          sound: "siren",
        }),
      ],
    }),
    [],
  );
  expect(output.lastings[2]!.stopped).toBe(false);
  sound.update(makeState({ step: 6, objects: [] }), []);
  expect(output.lastings[2]!.stopped).toBe(true);
  expect(sound.active).toEqual([]);

  // Unmounting stops active lasting sounds and clears lastState.
  sound.update(
    makeState({
      step: 7,
      objects: [
        makeObject("beacon-1", {
          position: { x: 1, y: 0, z: 1 },
          sound: "siren",
        }),
      ],
    }),
    [],
  );
  expect(output.lastings[3]!.stopped).toBe(false);
  sound.unmount();
  expect(output.lastings[3]!.stopped).toBe(true);
  expect(sound.active).toEqual([]);
});

test("logs missing sounds once without repeating and skips pre-failed sounds", () => {
  const fake = createFakeSoundBackend();
  const sound = createSoundController(fake.backend);
  const log: LogEntry[] = [];

  sound.mount({
    sounds: new Map(),
    catalog: makeCatalog([["crate", "model", "/assets/crate.glb"]]),
    failedSounds: new Set(["already-failed"]),
    onLog: (entry) => log.push(entry),
  });
  fake.triggerGesture({ type: "pointer" });

  sound.update(
    makeState({
      step: 5,
      objects: [
        makeObject("speaker-1", { sound: "no-such-siren" }),
        makeObject("speaker-2", { sound: "already-failed" }),
      ],
    }),
    [
      {
        type: "sound",
        object: "switch-1",
        asset: "no-such-click",
        position: { x: 1, y: 0, z: 0 },
      },
      {
        type: "sound",
        object: "switch-2",
        asset: "crate",
        position: { x: 2, y: 0, z: 0 },
      },
    ],
  );

  // Repeating the same missing sounds on a later step must not duplicate logs.
  sound.update(
    makeState({
      step: 6,
      objects: [makeObject("speaker-1", { sound: "no-such-siren" })],
    }),
    [
      {
        type: "sound",
        object: "switch-1",
        asset: "no-such-click",
        position: { x: 1, y: 0, z: 0 },
      },
    ],
  );

  expect(log).toEqual([
    {
      step: 5,
      kind: "error",
      text: 'Missing sound Asset "no-such-click"',
      object: "switch-1",
    },
    {
      step: 5,
      kind: "error",
      text: 'Missing sound Asset "crate"',
      object: "switch-2",
    },
    {
      step: 5,
      kind: "error",
      text: 'Missing sound Asset "no-such-siren"',
      object: "speaker-1",
    },
  ]);
  expect(fake.loggedErrors).toEqual([
    'Missing sound Asset "no-such-click"',
    'Missing sound Asset "crate"',
    'Missing sound Asset "no-such-siren"',
  ]);
  expect(sound.started).toEqual([]);
  expect(sound.active).toEqual([]);
});

test("lazily loads sounds from catalog, replays queued one-shots and lasting sounds, and reuses cached sounds after restart", async () => {
  const fake = createFakeSoundBackend();
  const catalog = makeCatalog([
    ["click", "sound", "/assets/click.mp3"],
    ["siren", "sound", "/assets/siren.mp3"],
    ["broken", "sound", "/assets/broken.mp3"],
  ]);
  const sound = createSoundController(fake.backend, { catalog });
  const log: LogEntry[] = [];

  sound.mount({
    sounds: new Map(),
    onLog: (entry) => log.push(entry),
  });
  fake.triggerGesture({ type: "pointer" });
  const output = fake.outputs[0]!;

  // Trigger two one-shots for the same lazy sound and one lasting lazy sound.
  sound.update(
    makeState({
      step: 1,
      objects: [
        makeObject("beacon-1", {
          position: { x: 3, y: 0, z: -1 },
          sound: "siren",
        }),
      ],
    }),
    [
      {
        type: "sound",
        object: "switch-1",
        asset: "click",
        position: { x: 1, y: 0, z: 0 },
      },
      {
        type: "sound",
        object: "switch-2",
        asset: "click",
        position: { x: 2, y: 0, z: 0 },
      },
      {
        type: "sound",
        object: "switch-3",
        asset: "broken",
        position: { x: 0, y: 0, z: 0 },
      },
    ],
  );

  // Deduplicated: one request per sound.
  expect(fake.loadRequests.map((r) => r.name)).toEqual([
    "click",
    "broken",
    "siren",
  ]);
  expect(sound.started).toEqual([]);

  // Resolve click, broken (error), and siren.
  fake.loadRequests[0]!.resolve({ ok: true, sound: "buf:click" });
  fake.loadRequests[1]!.resolve({
    ok: false,
    error: 'Failed to load sound "broken" from /assets/broken.mp3',
  });
  fake.loadRequests[2]!.resolve({ ok: true, sound: "buf:siren" });
  await Promise.resolve();

  expect(output.oneShots).toEqual([
    { sound: "buf:click", position: { x: 1, y: 0, z: 0 } },
    { sound: "buf:click", position: { x: 2, y: 0, z: 0 } },
  ]);
  expect(sound.started).toEqual([
    {
      name: "click",
      loop: false,
      position: { x: 1, y: 0, z: 0 },
      object: "switch-1",
    },
    {
      name: "click",
      loop: false,
      position: { x: 2, y: 0, z: 0 },
      object: "switch-2",
    },
    {
      name: "siren",
      loop: true,
      position: { x: 3, y: 0, z: -1 },
      object: "beacon-1",
    },
  ]);
  expect(sound.active).toEqual([
    {
      name: "siren",
      loop: true,
      position: { x: 3, y: 0, z: -1 },
      object: "beacon-1",
    },
  ]);
  expect(log).toEqual([
    {
      step: 1,
      kind: "error",
      text: 'Failed to load sound "broken" from /assets/broken.mp3',
      object: "switch-3",
    },
  ]);

  // After unmount + remount (Restart), previously lazily loaded sound plays immediately without refetching.
  sound.unmount();
  sound.mount({ sounds: new Map() });
  sound.update(makeState({ step: 1 }), [
    {
      type: "sound",
      object: "switch-1",
      asset: "click",
      position: { x: 5, y: 0, z: 5 },
    },
  ]);
  expect(fake.loadRequests).toHaveLength(3);
  expect(sound.started).toEqual([
    {
      name: "click",
      loop: false,
      position: { x: 5, y: 0, z: 5 },
      object: "switch-1",
    },
  ]);
});

test("lazy load resolving after unmount or dispose does not play or log into the wrong run", async () => {
  const fake = createFakeSoundBackend();
  const catalog = makeCatalog([
    ["click", "sound", "/assets/click.mp3"],
    ["siren", "sound", "/assets/siren.mp3"],
    ["broken", "sound", "/assets/broken.mp3"],
  ]);
  const sound = createSoundController(fake.backend);
  const run1Log: LogEntry[] = [];
  const run2Log: LogEntry[] = [];

  sound.mount({
    sounds: new Map(),
    catalog,
    onLog: (entry) => run1Log.push(entry),
  });
  fake.triggerGesture({ type: "pointer" });
  const output = fake.outputs[0]!;

  sound.update(
    makeState({
      step: 1,
      objects: [
        makeObject("beacon-1", {
          position: { x: 2, y: 0, z: 0 },
          sound: "siren",
        }),
      ],
    }),
    [
      {
        type: "sound",
        object: "switch-1",
        asset: "click",
        position: { x: 1, y: 0, z: 0 },
      },
      {
        type: "sound",
        object: "switch-2",
        asset: "broken",
        position: { x: 1, y: 0, z: 0 },
      },
    ],
  );
  expect(fake.loadRequests).toHaveLength(3);

  // Unmount and mount a new run before any of run 1's lazy loads resolve.
  sound.unmount();
  sound.mount({
    sounds: new Map(),
    catalog,
    onLog: (entry) => run2Log.push(entry),
  });

  fake.loadRequests[0]!.resolve({ ok: true, sound: "buf:click" });
  fake.loadRequests[1]!.resolve({ ok: false, error: "load failed" });
  fake.loadRequests[2]!.resolve({ ok: true, sound: "buf:siren" });
  await Promise.resolve();

  expect(output.oneShots).toEqual([]);
  expect(output.lastings).toEqual([]);
  expect(sound.started).toEqual([]);
  expect(sound.active).toEqual([]);
  expect(run1Log).toEqual([]);
  expect(run2Log).toEqual([]);

  // Lazy load resolving after dispose also does nothing.
  sound.mount({
    sounds: new Map(),
    catalog: makeCatalog([["door", "sound", "/assets/door.mp3"]]),
    onLog: (entry) => run2Log.push(entry),
  });
  sound.update(makeState({ step: 1 }), [
    {
      type: "sound",
      object: "door-1",
      asset: "door",
      position: { x: 0, y: 0, z: 0 },
    },
  ]);
  expect(fake.loadRequests).toHaveLength(4);

  sound.dispose();
  fake.loadRequests[3]!.resolve({ ok: true, sound: "buf:door" });
  await Promise.resolve();

  expect(output.oneShots).toEqual([]);
  expect(sound.started).toEqual([]);
  expect(run2Log).toEqual([]);
});

test("lazy load requested before unlock does not replay stale one-shots on unlock, and survives overlapping remount", async () => {
  const fake = createFakeSoundBackend();
  const catalog = makeCatalog([["click", "sound", "/assets/click.mp3"]]);
  const sound = createSoundController(fake.backend);

  // Run 1 requests click while locked: starts loading, does not queue one-shot.
  sound.mount({ sounds: new Map(), catalog });
  sound.update(makeState({ step: 1 }), [
    {
      type: "sound",
      object: "switch-1",
      asset: "click",
      position: { x: 1, y: 0, z: 0 },
    },
  ]);
  expect(fake.loadRequests).toHaveLength(1);

  // Remount into Run 2, unlock, and request click again while the same load is still in flight.
  sound.mount({ sounds: new Map(), catalog });
  fake.triggerGesture({ type: "pointer" });
  sound.update(makeState({ step: 2 }), [
    {
      type: "sound",
      object: "switch-2",
      asset: "click",
      position: { x: 9, y: 0, z: 0 },
    },
  ]);
  // Reuses the in-flight request rather than starting a duplicate fetch.
  expect(fake.loadRequests).toHaveLength(1);

  fake.loadRequests[0]!.resolve({ ok: true, sound: "buf:click" });
  await Promise.resolve();

  // Only Run 2's unlocked one-shot plays.
  expect(sound.started).toEqual([
    {
      name: "click",
      loop: false,
      position: { x: 9, y: 0, z: 0 },
      object: "switch-2",
    },
  ]);
});

test("suspends and resumes output on visibility changes and retries resume when output starts suspended", () => {
  const fake = createFakeSoundBackend({ initialRunning: false });
  const sound = createSoundController(fake.backend);

  // Visibility changes before unlock do not create an output.
  fake.setHidden(true);
  expect(fake.outputs).toHaveLength(0);
  fake.setHidden(false);
  expect(fake.outputs).toHaveLength(0);

  // Unlock while page is hidden: output starts suspended, does not resume while hidden, keeps unlock listeners.
  fake.setHidden(true);
  fake.triggerGesture({ type: "pointer" });
  expect(fake.outputs).toHaveLength(1);
  const output = fake.outputs[0]!;
  expect(output.resumeCount).toBe(0);
  expect(fake.unlockListenersActive).toBe(true);

  // Becoming visible resumes output, and a subsequent gesture sees running and detaches unlock listeners.
  fake.setHidden(false);
  expect(output.resumeCount).toBe(1);
  fake.triggerGesture({ type: "pointer" });
  expect(fake.unlockListenersActive).toBe(false);

  // Hiding suspends output; showing resumes output.
  fake.setHidden(true);
  expect(output.suspendCount).toBe(1);
  fake.setHidden(false);
  expect(output.resumeCount).toBe(2);

  // After dispose, visibility changes are ignored.
  sound.dispose();
  fake.setHidden(true);
  expect(output.suspendCount).toBe(1);
});
