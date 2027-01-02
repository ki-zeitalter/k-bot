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
  void controllerOptions;
  const mountedSounds = new Map<string, TSound>();
  const started: StartedSound[] = [];

  let unlocked = false;
  let mounted = false;
  let disposed = false;
  let muted = false;
  let output: SoundOutput<TSound> | undefined;
  let backgroundSound: string | undefined;
  let backgroundHandle: BackgroundHandle | undefined;
  let listenerPosition: Position = { x: 0, y: 0, z: 0 };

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

  function startBackground(): void {
    if (!unlocked || !output || !backgroundSound || backgroundHandle) return;
    const sound = mountedSounds.get(backgroundSound);
    if (!sound) return;
    const handle = output.playBackground(sound);
    backgroundHandle = { name: backgroundSound, handle };
    started.push({ name: backgroundSound, loop: true });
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

  function unmountMission(): void {
    mounted = false;
    backgroundHandle?.handle.stop();
    backgroundHandle = undefined;
    started.length = 0;
    mountedSounds.clear();
    backgroundSound = undefined;
  }

  removeUnlockListeners = backend.listenUnlock(onGesture);
  removeVisibilityListener = backend.listenVisibility(() => {});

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
      return list;
    },
    mount(options) {
      if (disposed) return;
      unmountMission();
      mounted = true;
      for (const [name, sound] of options.sounds) {
        mountedSounds.set(name, sound);
      }
      backgroundSound = options.backgroundSound;
      startBackground();
    },
    unmount() {
      unmountMission();
    },
    update(state, events) {
      if (disposed || !mounted) return;
      listenerPosition = { ...state.android.position };
      output?.setListenerPosition(listenerPosition);

      for (const event of events) {
        if (event.type === "sound") {
          playPositional(
            event.asset,
            mountedSounds.get(event.asset),
            event.position,
            event.object,
          );
        } else if (event.type === "landing") {
          playPositional(
            "landing",
            mountedSounds.get("landing"),
            event.position,
          );
        }
      }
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
      removeUnlockListeners?.();
      removeUnlockListeners = undefined;
      removeVisibilityListener?.();
      removeVisibilityListener = undefined;
      output?.close();
      output = undefined;
    },
  };
}
