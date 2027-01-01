import type {
  Position,
  SimulationEvent,
  SimulationState,
} from "../simulation/index.ts";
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
}

export interface Sound {
  readonly muted: boolean;
  readonly started: readonly StartedSound[];
  /** Applies the latest Simulation state and plays any Simulation Events from the frame. */
  update(state: SimulationState, events: readonly SimulationEvent[]): void;
  /** Mutes or unmutes all sounds. */
  toggleMute(): void;
  /** Stops all playing sounds and removes event listeners. */
  dispose(): void;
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

export function createSound(
  options: SoundOptions,
  target: Window = window,
): Sound {
  const { sounds, backgroundSound } = options;
  const started: StartedSound[] = [];
  let unlocked = false;
  let disposed = false;
  let muted = options.muted ?? false;
  let context: AudioContext | undefined;
  let masterGain: GainNode | undefined;
  let listenerPosition: Position = { x: 0, y: 0, z: 0 };

  function startBackground(audioContext: AudioContext, destination: AudioNode) {
    if (!backgroundSound) return;
    const buffer = sounds.get(backgroundSound);
    if (!buffer) return;
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = audioContext.createGain();
    gain.gain.value = BACKGROUND_GAIN;
    source.connect(gain);
    gain.connect(destination);
    source.start();
    started.push({ name: backgroundSound, loop: true });
  }

  function playPositional(
    audioContext: AudioContext,
    destination: AudioNode,
    name: SoundName,
    buffer: AudioBuffer | undefined,
    position: Position,
  ) {
    if (!buffer) return;
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    const panner = new PannerNode(audioContext, {
      panningModel: "HRTF",
      distanceModel: "inverse",
      refDistance: 1,
      rolloffFactor: 1,
      positionX: position.x,
      positionY: position.y,
      positionZ: position.z,
    });
    source.connect(panner);
    panner.connect(destination);
    source.addEventListener("ended", () => panner.disconnect(), { once: true });
    source.start();
    started.push({ name, loop: false, position: { ...position } });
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

  function onGesture(event: Event) {
    if (disposed || isShortcutKey(event)) return;
    if (!unlocked) {
      unlocked = true;
      context = new AudioContext();
      masterGain = context.createGain();
      masterGain.gain.value = muted ? 0 : 1;
      masterGain.connect(context.destination);
      setListenerOrientation(context.listener);
      setListenerPosition(context.listener, listenerPosition);
      startBackground(context, masterGain);
    }
    resumeIfActive();
    if (context?.state === "running") removeUnlockListeners();
  }

  function onVisibilityChange() {
    if (!context || disposed) return;
    if (target.document.hidden) void context.suspend();
    else void context.resume();
  }

  target.addEventListener("keydown", onGesture);
  target.addEventListener("pointerdown", onGesture, true);
  target.addEventListener("click", onGesture, true);
  target.document.addEventListener("visibilitychange", onVisibilityChange);

  return {
    get muted() {
      return muted;
    },
    get started() {
      return started.slice();
    },
    toggleMute() {
      muted = !muted;
      if (masterGain) masterGain.gain.value = muted ? 0 : 1;
    },
    update(state, events) {
      if (disposed) return;
      listenerPosition = state.android.position;
      if (context) setListenerPosition(context.listener, listenerPosition);
      if (!unlocked || !context || !masterGain) return;
      for (const event of events) {
        if (event.type === "landing") {
          playPositional(
            context,
            masterGain,
            "landing",
            sounds.get("landing"),
            event.position,
          );
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      removeUnlockListeners();
      target.document.removeEventListener(
        "visibilitychange",
        onVisibilityChange,
      );
      if (context) {
        void context.close();
        context = undefined;
        masterGain = undefined;
      }
    },
  };
}
