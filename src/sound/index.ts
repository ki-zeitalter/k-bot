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
  readonly started: readonly StartedSound[];
  /** Applies the latest Simulation state and plays any Simulation Events from the frame. */
  update(state: SimulationState, events: readonly SimulationEvent[]): void;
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
  let context: AudioContext | undefined;
  let masterGain: GainNode | undefined;
  let listenerPosition: Position = { x: 0, y: 0, z: 0 };

  function startHum(audio: AudioContext, destination: AudioNode) {
    if (!sounds.stationHum) return;
    const source = audio.createBufferSource();
    source.buffer = sounds.stationHum;
    source.loop = true;
    const gain = audio.createGain();
    gain.gain.value = HUM_GAIN;
    source.connect(gain);
    gain.connect(destination);
    source.start();
    started.push({ name: "station-hum", loop: true });
  }

  function playPositional(
    audio: AudioContext,
    destination: AudioNode,
    name: SoundName,
    buffer: AudioBuffer | undefined,
    position: Position,
  ) {
    if (!buffer) return;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    const panner = new PannerNode(audio, {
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
    source.start();
    started.push({ name, loop: false, position: { ...position } });
  }

  function resumeIfActive() {
    if (context && !document.hidden && context.state === "suspended") {
      void context.resume();
    }
  }

  function removeUnlockListeners() {
    target.removeEventListener("keydown", onGesture);
    target.removeEventListener("pointerdown", onGesture, true);
    target.removeEventListener("click", onGesture, true);
  }

  function onGesture() {
    if (!unlocked) {
      unlocked = true;
      context = new AudioContext();
      masterGain = context.createGain();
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
  document.addEventListener("visibilitychange", () => {
    if (!context) return;
    if (document.hidden) void context.suspend();
    else void context.resume();
  });

  return {
    get started() {
      return started.slice();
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
