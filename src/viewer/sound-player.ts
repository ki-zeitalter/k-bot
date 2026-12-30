/** Plays one sound at a time. */
export interface SoundPlayer {
  readonly playing: boolean;
  start(sound: AudioBuffer, loop: boolean): void;
  setLoop(loop: boolean): void;
  stop(): void;
}

/** `onEnd` is called when a sound ends by itself or is stopped. */
export function createSoundPlayer(onEnd: () => void): SoundPlayer {
  let context: AudioContext | undefined;
  let source: AudioBufferSourceNode | undefined;

  function stop() {
    if (!source) return;
    source.stop();
    source = undefined;
    onEnd();
  }

  return {
    get playing() {
      return source !== undefined;
    },
    start(sound, loop) {
      stop();
      // Created at the first click, because browsers block sound until then.
      context ??= new AudioContext();
      const started = context.createBufferSource();
      started.buffer = sound;
      started.loop = loop;
      started.connect(context.destination);
      started.addEventListener("ended", () => {
        if (source === started) stop();
      });
      started.start();
      source = started;
    },
    setLoop(loop) {
      if (source) source.loop = loop;
    },
    stop,
  };
}
