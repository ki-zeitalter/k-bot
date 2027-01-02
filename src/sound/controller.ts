import type { AssetEntry } from "../asset-catalog/types.ts";
import type {
  LogEntry,
  Position,
  SimulationEvent,
  SimulationState,
} from "../simulation/index.ts";
import type { SoundName, StartedSound } from "./types.ts";

export interface SoundMountOptions<TSound = unknown> {
  readonly sounds: ReadonlyMap<string, TSound>;
  readonly backgroundSound?: string;
  /** Asset catalog for lazy-loading sounds named dynamically at runtime. */
  readonly catalog?: ReadonlyMap<string, AssetEntry>;
  /** Sound names already logged as failed during Mission loading. */
  readonly failedSounds?: ReadonlySet<string>;
  /** Receives log entries for missing or unloadable sounds requested during play. */
  readonly onLog?: (entry: LogEntry) => void;
}

export interface SoundControllerOptions {
  /** Fallback asset catalog used when `mount` does not supply one. */
  readonly catalog?: ReadonlyMap<string, AssetEntry>;
}

export interface Sound<TSound = unknown> {
  readonly muted: boolean;
  readonly unlocked: boolean;
  readonly started: readonly StartedSound[];
  /** Lasting sounds currently playing (background sound and active object sounds). */
  readonly active: readonly StartedSound[];
  /** Attaches a Mission's preloaded sounds and playback settings, replacing any previous mount. */
  mount(options: SoundMountOptions<TSound>): void;
  /** Stops active sounds and clears per-Mission state while keeping page-lifetime state intact. */
  unmount(): void;
  /** Applies the latest Simulation state and plays any Simulation Events from the frame. */
  update(state: SimulationState, events: readonly SimulationEvent[]): void;
  /** Mutes or unmutes all sounds. */
  toggleMute(): void;
  /** Stops all playing sounds, closes the output, and removes listeners permanently. */
  dispose(): void;
}

export type SoundGesture =
  | {
      readonly type: "keydown";
      readonly key: string;
      readonly ctrlKey: boolean;
      readonly metaKey: boolean;
      readonly altKey: boolean;
    }
  | { readonly type: "pointer" };

export interface SoundPlaybackHandle {
  stop(): void;
}

export interface PositionalSoundHandle extends SoundPlaybackHandle {
  setPosition(position: Position): void;
}

export interface SoundOutput<TSound> {
  readonly running: boolean;
  setMuted(muted: boolean): void;
  setListenerPosition(position: Position): void;
  playOneShot(sound: TSound, position: Position): void;
  playBackground(sound: TSound): SoundPlaybackHandle;
  playLasting(sound: TSound, position: Position): PositionalSoundHandle;
  suspend(): void;
  resume(): void;
  close(): void;
}

export type SoundLoadResult<TSound> =
  | { readonly ok: true; readonly sound: TSound }
  | { readonly ok: false; readonly error: string };

export interface SoundBackend<TSound> {
  listenUnlock(onGesture: (gesture: SoundGesture) => void): () => void;
  listenVisibility(onVisibilityChange: (hidden: boolean) => void): () => void;
  isHidden(): boolean;
  createOutput(muted: boolean, listenerPosition: Position): SoundOutput<TSound>;
  loadSound(url: string, name: string): Promise<SoundLoadResult<TSound>>;
  logError?(message: string): void;
}

interface BackgroundHandle {
  readonly name: SoundName;
  readonly handle: SoundPlaybackHandle;
}

interface LastingObjectHandle {
  readonly name: SoundName;
  readonly handle: PositionalSoundHandle;
  position: Position;
}

interface PendingOneShot {
  readonly name: SoundName;
  readonly position: Position;
  readonly objectId?: string;
}

const MODIFIER_KEYS = new Set(["Control", "Alt", "Meta"]);

function isShortcutGesture(gesture: SoundGesture): boolean {
  return (
    gesture.type === "keydown" &&
    (gesture.ctrlKey ||
      gesture.metaKey ||
      gesture.altKey ||
      MODIFIER_KEYS.has(gesture.key))
  );
}

export function createSoundController<TSound>(
  backend: SoundBackend<TSound>,
  controllerOptions: SoundControllerOptions = {},
): Sound<TSound> {
  const defaultCatalog = controllerOptions.catalog;
  const mountedSounds = new Map<string, TSound>();
  const lazyCache = new Map<string, TSound>();
  const inFlightLoads = new Map<string, Promise<SoundLoadResult<TSound>>>();
  const loggedMissing = new Set<string>();
  const mountedPendingLoads = new Set<string>();
  const pendingOneShots = new Map<string, PendingOneShot[]>();
  const started: StartedSound[] = [];
  const lastingHandles = new Map<string, LastingObjectHandle>();

  let unlocked = false;
  let mounted = false;
  let disposed = false;
  let muted = false;
  let mountGeneration = 0;
  let output: SoundOutput<TSound> | undefined;
  let backgroundSound: string | undefined;
  let mountCatalog: ReadonlyMap<string, AssetEntry> | undefined;
  let onLog: ((entry: LogEntry) => void) | undefined;
  let backgroundHandle: BackgroundHandle | undefined;
  let listenerPosition: Position = { x: 0, y: 0, z: 0 };
  let lastState: SimulationState | undefined;

  let removeUnlockListeners: (() => void) | undefined;
  let removeVisibilityListener: (() => void) | undefined;

  function playPositional(
    name: SoundName,
    sound: TSound | undefined,
    position: Position,
    objectId?: string,
  ): void {
    if (!unlocked || !output || sound === undefined) return;
    output.playOneShot(sound, position);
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
      ...(objectId !== undefined ? { object: objectId } : {}),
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
    if (mountedPendingLoads.has(name)) return;
    mountedPendingLoads.add(name);
    const generation = mountGeneration;

    let loadPromise = inFlightLoads.get(url);
    if (!loadPromise) {
      loadPromise = backend.loadSound(url, name);
      inFlightLoads.set(url, loadPromise);
    }
    const activePromise = loadPromise;

    void activePromise.then((result) => {
      if (inFlightLoads.get(url) === activePromise) {
        inFlightLoads.delete(url);
      }
      if (result.ok && !disposed) {
        lazyCache.set(url, result.sound);
      }
      if (disposed || generation !== mountGeneration) return;

      mountedPendingLoads.delete(name);
      const queuedShots = pendingOneShots.get(name);
      pendingOneShots.delete(name);
      if (!result.ok) {
        loggedMissing.add(name);
        recordSoundError(step, result.error, objectId);
        return;
      }

      mountedSounds.set(name, result.sound);
      for (const shot of queuedShots ?? []) {
        playPositional(shot.name, result.sound, shot.position, shot.objectId);
      }
      if (unlocked && lastState) syncLastingSounds(lastState);
    });
  }

  function ensureSoundLoaded(
    name: string,
    step: number,
    objectId?: string,
    pendingShot?: PendingOneShot,
  ): TSound | undefined {
    const existing = mountedSounds.get(name);
    if (existing !== undefined || loggedMissing.has(name)) return existing;

    const catalog = mountCatalog ?? defaultCatalog;
    const asset = catalog?.get(name);
    if (asset?.kind === "sound") {
      const cached = lazyCache.get(asset.url);
      if (cached !== undefined) {
        mountedSounds.set(name, cached);
        return cached;
      }
      if (pendingShot && unlocked) queueOneShot(name, pendingShot);
      startLazySoundLoad(name, asset.url, step, objectId);
      return undefined;
    }

    loggedMissing.add(name);
    const message = `Missing sound Asset "${name}"`;
    (backend.logError ?? console.error)(message);
    recordSoundError(step, message, objectId);
    return undefined;
  }

  function startBackground(): void {
    if (!unlocked || !output || !backgroundSound || backgroundHandle) return;
    const sound = mountedSounds.get(backgroundSound);
    if (sound === undefined) return;
    const handle = output.playBackground(sound);
    backgroundHandle = { name: backgroundSound, handle };
    started.push({ name: backgroundSound, loop: true });
  }

  function stopLastingFor(objectId: string): void {
    const existing = lastingHandles.get(objectId);
    if (!existing) return;
    existing.handle.stop();
    lastingHandles.delete(objectId);
  }

  function syncLastingSounds(state: SimulationState): void {
    const activeIds = new Set<string>();
    for (const obj of state.objects) {
      if (obj.sound === null) {
        stopLastingFor(obj.id);
        continue;
      }
      activeIds.add(obj.id);
      const sound = ensureSoundLoaded(obj.sound, state.step, obj.id);
      if (!unlocked || !output) continue;

      const existing = lastingHandles.get(obj.id);
      if (existing && existing.name === obj.sound) {
        existing.position = { ...obj.position };
        existing.handle.setPosition(obj.position);
        continue;
      }
      if (existing) stopLastingFor(obj.id);
      if (sound === undefined) continue;

      const position = { ...obj.position };
      const handle = output.playLasting(sound, position);
      lastingHandles.set(obj.id, { name: obj.sound, handle, position });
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

  function resumeIfActive(): void {
    if (output && !backend.isHidden() && !output.running) {
      output.resume();
    }
  }

  function unlockSound(): void {
    if (unlocked || disposed) return;
    unlocked = true;
    output = backend.createOutput(muted, listenerPosition);
    startBackground();
    if (lastState) syncLastingSounds(lastState);
  }

  function onGesture(gesture: SoundGesture): void {
    if (disposed || isShortcutGesture(gesture)) return;
    unlockSound();
    resumeIfActive();
    if (output?.running) {
      removeUnlockListeners?.();
      removeUnlockListeners = undefined;
    }
  }

  function onVisibilityChange(hidden: boolean): void {
    if (!output || disposed) return;
    if (hidden) output.suspend();
    else output.resume();
  }

  function unmountMission(): void {
    mounted = false;
    mountGeneration += 1;
    backgroundHandle?.handle.stop();
    backgroundHandle = undefined;
    for (const objectId of lastingHandles.keys()) {
      stopLastingFor(objectId);
    }
    started.length = 0;
    pendingOneShots.clear();
    mountedPendingLoads.clear();
    mountedSounds.clear();
    loggedMissing.clear();
    backgroundSound = undefined;
    mountCatalog = undefined;
    onLog = undefined;
    lastState = undefined;
  }

  removeUnlockListeners = backend.listenUnlock(onGesture);
  removeVisibilityListener = backend.listenVisibility(onVisibilityChange);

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
    mount(options) {
      if (disposed) return;
      unmountMission();
      mounted = true;
      mountGeneration += 1;
      for (const [name, sound] of options.sounds) {
        mountedSounds.set(name, sound);
      }
      if (options.failedSounds) {
        for (const name of options.failedSounds) {
          loggedMissing.add(name);
        }
      }
      backgroundSound = options.backgroundSound;
      mountCatalog = options.catalog;
      onLog = options.onLog;
      startBackground();
    },
    unmount() {
      unmountMission();
    },
    update(state, events) {
      if (disposed || !mounted) return;
      lastState = state;
      listenerPosition = { ...state.android.position };
      output?.setListenerPosition(listenerPosition);

      for (const event of events) {
        if (event.type === "sound") {
          const sound = ensureSoundLoaded(
            event.asset,
            state.step,
            event.object,
            {
              name: event.asset,
              position: { ...event.position },
              objectId: event.object,
            },
          );
          playPositional(event.asset, sound, event.position, event.object);
        } else if (event.type === "landing") {
          playPositional(
            "landing",
            mountedSounds.get("landing"),
            event.position,
          );
        }
      }

      syncLastingSounds(state);
    },
    toggleMute() {
      if (disposed) return;
      muted = !muted;
      output?.setMuted(muted);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unmountMission();
      lazyCache.clear();
      inFlightLoads.clear();
      removeUnlockListeners?.();
      removeUnlockListeners = undefined;
      removeVisibilityListener?.();
      removeVisibilityListener = undefined;
      output?.close();
      output = undefined;
    },
  };
}
