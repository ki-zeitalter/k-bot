import type {
  Position,
  SimulationEvent,
  SimulationState,
} from "../simulation/index.ts";
import type { LoadedSounds } from "./assets.ts";
import type { SoundName, StartedSound } from "./types.ts";

export { loadSounds, type LoadedSounds } from "./assets.ts";
export type { SoundName, StartedSound } from "./types.ts";

/** Keeps the ambient station hum quieter than one-time effects. */
const HUM_GAIN = 0.4;

export interface Sound {
  readonly muted: boolean;
  readonly started: readonly StartedSound[];
  /** Applies the latest Simulation state and plays any Simulation Events from the frame. */
  update(state: SimulationState, events: readonly SimulationEvent[]): void;
  /** Mutes or unmutes all sounds. */
  toggleMute(): void;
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

function setListenerPosition(listener: AudioListener, { x, y, z }: Position) {
  listener.positionX.value = x;
  listener.positionY.value = y;
  listener.positionZ.value = z;
}

function setListenerOrientation(listener: AudioListener) {
  // Match Rendering's isometric view so left and right on screen match left and right ears.
  listener.forwardX.value = -Math.SQRT1_2;
  listener.forwardY.value = 0;
  listener.forwardZ.value = -Math.SQRT1_2;
  listener.upX.value = 0;
  listener.upY.value = 1;
  listener.upZ.value = 0;
}

export function createSound(
  sounds: LoadedSounds,
  target: Window = window,
): Sound {
  const started: StartedSound[] = [];
  let unlocked = false;
  let muted = false;
  let context: AudioContext | undefined;
  let masterGain: GainNode | undefined;
  let listenerPosition: Position = { x: 0, y: 0, z: 0 };

  function startHum(audioContext: AudioContext, destination: AudioNode) {
    if (!sounds.stationHum) return;
    const source = audioContext.createBufferSource();
    source.buffer = sounds.stationHum;
    source.loop = true;
    const gain = audioContext.createGain();
    gain.gain.value = HUM_GAIN;
    source.connect(gain);
    gain.connect(destination);
    source.start();
    started.push({ name: "station-hum", loop: true });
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
    if (isShortcutKey(event)) return;
    if (!unlocked) {
      unlocked = true;
      context = new AudioContext();
      masterGain = context.createGain();
      masterGain.gain.value = muted ? 0 : 1;
      masterGain.connect(context.destination);
      setListenerOrientation(context.listener);
      setListenerPosition(context.listener, listenerPosition);
      startHum(context, masterGain);
    }
    resumeIfActive();
    if (context?.state === "running") removeUnlockListeners();
  }

  target.addEventListener("keydown", onGesture);
  target.addEventListener("pointerdown", onGesture, true);
  target.addEventListener("click", onGesture, true);
  target.document.addEventListener("visibilitychange", () => {
    if (!context) return;
    if (target.document.hidden) void context.suspend();
    else void context.resume();
  });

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
      listenerPosition = state.object;
      if (context) setListenerPosition(context.listener, listenerPosition);
      if (!unlocked || !context || !masterGain) return;
      for (const event of events) {
        if (event.type === "landing") {
          playPositional(
            context,
            masterGain,
            "landing",
            sounds.landing,
            event.position,
          );
        }
      }
    },
  };
}
