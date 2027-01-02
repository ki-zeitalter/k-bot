import type { Position } from "../simulation/index.ts";
import { loadSound } from "./assets.ts";
import {
  createSoundController,
  type PositionalSoundHandle,
  type Sound,
  type SoundBackend,
  type SoundControllerOptions,
  type SoundLoadResult,
  type SoundOutput,
  type SoundPlaybackHandle,
} from "./controller.ts";

export {
  loadMissionSounds,
  loadSound,
  type LoadedMissionSounds,
} from "./assets.ts";
export type {
  Sound,
  SoundControllerOptions,
  SoundMountOptions,
} from "./controller.ts";
export type { SoundName, StartedSound } from "./types.ts";

/** Keeps ambient background sound quieter than one-time effects. */
const BACKGROUND_GAIN = 0.4;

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

function createWebAudioOutput(
  muted: boolean,
  listenerPosition: Position,
): SoundOutput<AudioBuffer> {
  const context = new AudioContext();
  const masterGain = context.createGain();
  masterGain.gain.value = muted ? 0 : 1;
  masterGain.connect(context.destination);
  setListenerOrientation(context.listener);
  setListenerPosition(context.listener, listenerPosition);

  return {
    get running() {
      return context.state === "running";
    },
    setMuted(next) {
      masterGain.gain.value = next ? 0 : 1;
    },
    setListenerPosition(position) {
      setListenerPosition(context.listener, position);
    },
    playOneShot(buffer, position) {
      const source = context.createBufferSource();
      source.buffer = buffer;
      const panner = createPositionalPanner(context, position);
      source.connect(panner);
      panner.connect(masterGain);
      source.addEventListener("ended", () => panner.disconnect(), {
        once: true,
      });
      source.start();
    },
    playBackground(buffer): SoundPlaybackHandle {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const gain = context.createGain();
      gain.gain.value = BACKGROUND_GAIN;
      source.connect(gain);
      gain.connect(masterGain);
      source.start();
      return {
        stop() {
          stopSourceSafely(source);
          gain.disconnect();
        },
      };
    },
    playLasting(buffer, position): PositionalSoundHandle {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const panner = createPositionalPanner(context, position);
      source.connect(panner);
      panner.connect(masterGain);
      source.start();
      return {
        setPosition(next) {
          setPannerPosition(panner, next);
        },
        stop() {
          stopSourceSafely(source);
          panner.disconnect();
        },
      };
    },
    suspend() {
      void context.suspend();
    },
    resume() {
      void context.resume();
    },
    close() {
      void context.close();
    },
  };
}

function createBrowserSoundBackend(target: Window): SoundBackend<AudioBuffer> {
  return {
    listenUnlock(onGesture) {
      function onKeyDown(event: KeyboardEvent) {
        onGesture({
          type: "keydown",
          key: event.key,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
        });
      }
      function onPointer() {
        onGesture({ type: "pointer" });
      }
      target.addEventListener("keydown", onKeyDown);
      target.addEventListener("pointerdown", onPointer, true);
      target.addEventListener("click", onPointer, true);
      return () => {
        target.removeEventListener("keydown", onKeyDown);
        target.removeEventListener("pointerdown", onPointer, true);
        target.removeEventListener("click", onPointer, true);
      };
    },
    listenVisibility(onVisibilityChange) {
      function onChange() {
        onVisibilityChange(target.document.hidden);
      }
      target.document.addEventListener("visibilitychange", onChange);
      return () => {
        target.document.removeEventListener("visibilitychange", onChange);
      };
    },
    isHidden() {
      return target.document.hidden;
    },
    createOutput: createWebAudioOutput,
    async loadSound(url, name): Promise<SoundLoadResult<AudioBuffer>> {
      let error = "";
      const buffer = await loadSound(url, name, (message) => {
        error = message;
      });
      return buffer ? { ok: true, sound: buffer } : { ok: false, error };
    },
    logError(message) {
      console.error(message);
    },
  };
}

export function createSound(
  options: SoundControllerOptions = {},
  target: Window = window,
): Sound<AudioBuffer> {
  return createSoundController(createBrowserSoundBackend(target), options);
}
