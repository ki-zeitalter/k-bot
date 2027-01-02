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
  /** Whether a user gesture has already unlocked Web Audio on this page. */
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

  function ensureSoundLoaded(
    name: string,
    step: number,
    objectId?: string,
  ): AudioBuffer | undefined {
    const existing = loadedSounds.get(name);
    if (existing) return existing;
    if (loggedMissing.has(name) || pendingLoads.has(name)) return undefined;

    const asset = catalog?.get(name);
    if (asset?.kind === "sound") {
      pendingLoads.add(name);
      void loadSound(asset.url, name, (message) => {
        loggedMissing.add(name);
        onLog?.({
          step,
          kind: "error",
          text: message,
          ...(objectId ? { object: objectId } : {}),
        });
      }).then((buffer) => {
        pendingLoads.delete(name);
        if (disposed || !buffer) return;
        loadedSounds.set(name, buffer);
        if (unlocked && lastState) syncLastingSounds(lastState);
      });
      return undefined;
    }

    loggedMissing.add(name);
    const message = `Missing sound Asset "${name}"`;
    console.error(message);
    onLog?.({
      step,
      kind: "error",
      text: message,
      ...(objectId ? { object: objectId } : {}),
    });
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

  function playPositional(
    audioContext: AudioContext,
    destination: AudioNode,
    name: SoundName,
    buffer: AudioBuffer | undefined,
    position: Position,
    objectId?: string,
  ) {
    if (!buffer) return;
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    const panner = createPositionalPanner(audioContext, position);
    source.connect(panner);
    panner.connect(destination);
    source.addEventListener("ended", () => panner.disconnect(), { once: true });
    source.start();
    started.push({
      name,
      loop: false,
      position: { ...position },
      ...(objectId !== undefined ? { object: objectId } : {}),
    });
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

  function unlockAudio() {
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
    unlockAudio();
    resumeIfActive();
    if (context?.state === "running") removeUnlockListeners();
  }

  function onVisibilityChange() {
    if (!context || disposed) return;
    if (target.document.hidden) void context.suspend();
    else void context.resume();
  }

  if (options.unlocked) {
    unlockAudio();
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
          );
          if (unlocked && context && masterGain) {
            playPositional(
              context,
              masterGain,
              event.asset,
              buffer,
              event.position,
              event.object,
            );
          }
        } else if (event.type === "landing") {
          if (unlocked && context && masterGain) {
            playPositional(
              context,
              masterGain,
              "landing",
              loadedSounds.get("landing"),
              event.position,
            );
          }
        }
      }

      syncLastingSounds(state);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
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
