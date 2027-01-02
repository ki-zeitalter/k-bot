import type { AssetEntry } from "../asset-catalog/index.ts";
import type {
  LogEntry,
  Position,
  SimulationEvent,
  SimulationState,
} from "../simulation/index.ts";
import { loadSound } from "./assets.ts";
import type { SoundName, StartedSound } from "./types.ts";

export {
  loadMissionSounds,
  loadSound,
  type LoadedMissionSounds,
} from "./assets.ts";
export type { SoundName, StartedSound } from "./types.ts";

/** Keeps ambient background sound quieter than one-time effects. */
const BACKGROUND_GAIN = 0.4;

export interface SoundOptions {
  readonly sounds: ReadonlyMap<string, AudioBuffer>;
  readonly backgroundSound?: string;
  readonly muted?: boolean;
  /** Whether a user gesture has already unlocked Sound on this page. */
  readonly unlocked?: boolean;
  /** Asset catalog for lazy-loading sounds named dynamically at runtime. */
  readonly catalog?: ReadonlyMap<string, AssetEntry>;
  /** Sound names already logged as failed during Mission loading. */
  readonly failedSounds?: ReadonlySet<string>;
  /** Receives log entries for missing or unloadable sounds requested during play. */
  readonly onLog?: (entry: LogEntry) => void;
}

export interface Sound {
  readonly muted: boolean;
  readonly unlocked: boolean;
  readonly started: readonly StartedSound[];
  /** Lasting sounds currently playing (background sound and active object sounds). */
  readonly active: readonly StartedSound[];
  /** Applies the latest Simulation state and plays any Simulation Events from the frame. */
  update(state: SimulationState, events: readonly SimulationEvent[]): void;
  /** Mutes or unmutes all sounds. */
  toggleMute(): void;
  /** Stops all playing sounds and removes event listeners. */
  dispose(): void;
}

interface BackgroundHandle {
  readonly name: SoundName;
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
}

interface LastingObjectHandle {
  readonly name: SoundName;
  readonly source: AudioBufferSourceNode;
  readonly panner: PannerNode;
  position: Position;
}

interface PendingOneShot {
  readonly name: SoundName;
  readonly position: Position;
  readonly objectId?: string;
}

const MODIFIER_KEYS = new Set(["Control", "Alt", "Meta"]);

function isShortcutKey(event: Event): boolean {
  return (
    event instanceof KeyboardEvent &&
    (event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      MODIFIER_KEYS.has(event.key))
  );
}

// Firefox has no positionX, forwardX and so on. Every browser has the deprecated methods.
function setListenerPosition(listener: AudioListener, { x, y, z }: Position) {
  listener.setPosition(x, y, z);
}

function setListenerOrientation(listener: AudioListener) {
  // Match Rendering's isometric view so left and right on screen match left and right ears.
  listener.setOrientation(-Math.SQRT1_2, 0, -Math.SQRT1_2, 0, 1, 0);
}

function setPannerPosition(panner: PannerNode, { x, y, z }: Position) {
  panner.setPosition(x, y, z);
}

function createPositionalPanner(
  audioContext: AudioContext,
  position: Position,
): PannerNode {
  return new PannerNode(audioContext, {
    panningModel: "HRTF",
    distanceModel: "inverse",
    refDistance: 1,
    rolloffFactor: 1,
    positionX: position.x,
    positionY: position.y,
    positionZ: position.z,
  });
}

function stopSourceSafely(source: AudioBufferSourceNode) {
  try {
    source.stop();
  } catch {
    // Source may already have stopped.
  }
  source.disconnect();
}

export function createSound(
  options: SoundOptions,
  target: Window = window,
): Sound {
  const { backgroundSound, catalog, onLog } = options;
  const loadedSounds = new Map<string, AudioBuffer>(options.sounds);
  const loggedMissing = new Set<string>(options.failedSounds);
  const pendingLoads = new Set<string>();
  const pendingOneShots = new Map<string, PendingOneShot[]>();
  const started: StartedSound[] = [];
  const lastingHandles = new Map<string, LastingObjectHandle>();

  let unlocked = false;
  let disposed = false;
  let muted = options.muted ?? false;
  let context: AudioContext | undefined;
  let masterGain: GainNode | undefined;
  let backgroundHandle: BackgroundHandle | undefined;
  let listenerPosition: Position = { x: 0, y: 0, z: 0 };
  let lastState: SimulationState | undefined;

  function playPositional(
    name: SoundName,
    buffer: AudioBuffer | undefined,
    position: Position,
    objectId?: string,
  ) {
    if (!unlocked || !context || !masterGain || !buffer) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const panner = createPositionalPanner(context, position);
    source.connect(panner);
    panner.connect(masterGain);
    source.addEventListener("ended", () => panner.disconnect(), { once: true });
    source.start();
    started.push({
      name,
      loop: false,
      position: { ...position },
      ...(objectId !== undefined ? { object: objectId } : {}),
    });
  }

  function recordSoundError(
    step: number,
    text: string,
    objectId?: string,
  ): void {
    onLog?.({
      step,
      kind: "error",
      text,
      ...(objectId ? { object: objectId } : {}),
    });
  }

  function queueOneShot(name: string, pendingShot: PendingOneShot): void {
    const queued = pendingOneShots.get(name);
    if (queued) queued.push(pendingShot);
    else pendingOneShots.set(name, [pendingShot]);
  }

  function startLazySoundLoad(
    name: string,
    url: string,
    step: number,
    objectId?: string,
  ): void {
    if (pendingLoads.has(name)) return;
    pendingLoads.add(name);
    void loadSound(url, name, (message) => {
      if (disposed) return;
      loggedMissing.add(name);
      pendingOneShots.delete(name);
      recordSoundError(step, message, objectId);
    }).then((buffer) => {
      pendingLoads.delete(name);
      const queuedShots = pendingOneShots.get(name);
      pendingOneShots.delete(name);
      if (disposed || !buffer) return;
      loadedSounds.set(name, buffer);
      for (const shot of queuedShots ?? []) {
        playPositional(shot.name, buffer, shot.position, shot.objectId);
      }
      if (unlocked && lastState) syncLastingSounds(lastState);
    });
  }

  function ensureSoundLoaded(
    name: string,
    step: number,
    objectId?: string,
    pendingShot?: PendingOneShot,
  ): AudioBuffer | undefined {
    const existing = loadedSounds.get(name);
    if (existing || loggedMissing.has(name)) return existing;

    const asset = catalog?.get(name);
    if (asset?.kind === "sound") {
      if (pendingShot && unlocked) queueOneShot(name, pendingShot);
      startLazySoundLoad(name, asset.url, step, objectId);
      return undefined;
    }

    loggedMissing.add(name);
    const message = `Missing sound Asset "${name}"`;
    console.error(message);
    recordSoundError(step, message, objectId);
    return undefined;
  }

  function startBackground(audioContext: AudioContext, destination: AudioNode) {
    if (!backgroundSound) return;
    const buffer = loadedSounds.get(backgroundSound);
    if (!buffer) return;
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = audioContext.createGain();
    gain.gain.value = BACKGROUND_GAIN;
    source.connect(gain);
    gain.connect(destination);
    source.start();
    backgroundHandle = { name: backgroundSound, source, gain };
    started.push({ name: backgroundSound, loop: true });
  }

  function stopLastingFor(objectId: string) {
    const handle = lastingHandles.get(objectId);
    if (!handle) return;
    stopSourceSafely(handle.source);
    handle.panner.disconnect();
    lastingHandles.delete(objectId);
  }

  function syncLastingSounds(state: SimulationState) {
    const activeIds = new Set<string>();
    for (const obj of state.objects) {
      if (obj.sound === null) {
        stopLastingFor(obj.id);
        continue;
      }
      activeIds.add(obj.id);
      const buffer = ensureSoundLoaded(obj.sound, state.step, obj.id);
      if (!unlocked || !context || !masterGain) continue;

      const existing = lastingHandles.get(obj.id);
      if (existing && existing.name === obj.sound) {
        existing.position = { ...obj.position };
        setPannerPosition(existing.panner, obj.position);
        continue;
      }
      if (existing) stopLastingFor(obj.id);
      if (!buffer) continue;

      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const panner = createPositionalPanner(context, obj.position);
      source.connect(panner);
      panner.connect(masterGain);
      source.start();

      const position = { ...obj.position };
      lastingHandles.set(obj.id, {
        name: obj.sound,
        source,
        panner,
        position,
      });
      started.push({
        name: obj.sound,
        loop: true,
        position,
        object: obj.id,
      });
    }

    for (const objectId of lastingHandles.keys()) {
      if (!activeIds.has(objectId)) stopLastingFor(objectId);
    }
  }

  function resumeIfActive() {
    if (context && !target.document.hidden && context.state === "suspended") {
      void context.resume();
    }
  }

  function removeUnlockListeners() {
    target.removeEventListener("keydown", onGesture);
    target.removeEventListener("pointerdown", onGesture, true);
    target.removeEventListener("click", onGesture, true);
  }

  function unlockSound() {
    if (unlocked || disposed) return;
    unlocked = true;
    context = new AudioContext();
    masterGain = context.createGain();
    masterGain.gain.value = muted ? 0 : 1;
    masterGain.connect(context.destination);
    setListenerOrientation(context.listener);
    setListenerPosition(context.listener, listenerPosition);
    startBackground(context, masterGain);
    if (lastState) syncLastingSounds(lastState);
  }

  function onGesture(event: Event) {
    if (disposed || isShortcutKey(event)) return;
    unlockSound();
    resumeIfActive();
    if (context?.state === "running") removeUnlockListeners();
  }

  function onVisibilityChange() {
    if (!context || disposed) return;
    if (target.document.hidden) void context.suspend();
    else void context.resume();
  }

  if (options.unlocked) {
    unlockSound();
    resumeIfActive();
  }
  if (!unlocked || context?.state !== "running") {
    target.addEventListener("keydown", onGesture);
    target.addEventListener("pointerdown", onGesture, true);
    target.addEventListener("click", onGesture, true);
  }
  target.document.addEventListener("visibilitychange", onVisibilityChange);

  return {
    get muted() {
      return muted;
    },
    get unlocked() {
      return unlocked;
    },
    get started() {
      return started.slice();
    },
    get active() {
      const list: StartedSound[] = [];
      if (backgroundHandle) {
        list.push({ name: backgroundHandle.name, loop: true });
      }
      for (const [objectId, handle] of lastingHandles) {
        list.push({
          name: handle.name,
          loop: true,
          position: { ...handle.position },
          object: objectId,
        });
      }
      return list;
    },
    toggleMute() {
      muted = !muted;
      if (masterGain) masterGain.gain.value = muted ? 0 : 1;
    },
    update(state, events) {
      if (disposed) return;
      lastState = state;
      listenerPosition = state.android.position;
      if (context) setListenerPosition(context.listener, listenerPosition);

      for (const event of events) {
        if (event.type === "sound") {
          const buffer = ensureSoundLoaded(
            event.asset,
            state.step,
            event.object,
            {
              name: event.asset,
              position: { ...event.position },
              objectId: event.object,
            },
          );
          playPositional(event.asset, buffer, event.position, event.object);
        } else if (event.type === "landing") {
          playPositional(
            "landing",
            loadedSounds.get("landing"),
            event.position,
          );
        }
      }

      syncLastingSounds(state);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pendingOneShots.clear();
      removeUnlockListeners();
      target.document.removeEventListener(
        "visibilitychange",
        onVisibilityChange,
      );
      if (backgroundHandle) {
        stopSourceSafely(backgroundHandle.source);
        backgroundHandle.gain.disconnect();
        backgroundHandle = undefined;
      }
      for (const objectId of lastingHandles.keys()) {
        stopLastingFor(objectId);
      }
      if (context) {
        void context.close();
        context = undefined;
        masterGain = undefined;
      }
    },
  };
}
