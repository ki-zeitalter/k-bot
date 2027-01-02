import type { Interpolation } from "../rendering/interpolation.ts";
import {
  createStepClock,
  type LogEntry,
  type Mission,
  type MissionFloor,
  type MissionLight,
  type MissionOutcome,
  type Position,
  type SimulationEvent,
  type SimulationInput,
  type SimulationState,
} from "../simulation/index.ts";
import type { StartedSound } from "../sound/types.ts";
import type { MissionRunner } from "./index.ts";

/** Stops catching up steps for this frame on a very slow PC so the browser can draw a frame. */
export const MAX_FRAME_STEP_MS = 100;

export interface LoadedMission<
  TModel = unknown,
  TSound = unknown,
  TTexture = unknown,
> {
  readonly mission: Mission;
  /** Warnings from opening or reading the Mission that have not been logged to the console yet. */
  readonly warnings?: readonly LogEntry[];
  /**
   * Full log entries collected while opening the Mission and loading its Assets (typically
   * starting with `warnings` plus already-logged Asset load entries). Stored as the initial
   * prefix of `session.log`; only `warnings` and subsequent Simulation entries are sent to `logger`.
   */
  readonly loadLog?: readonly LogEntry[];
  readonly models: ReadonlyMap<string, TModel>;
  readonly sounds: ReadonlyMap<string, TSound>;
  readonly textures?: ReadonlyMap<string, TTexture>;
  readonly failedSounds?: ReadonlySet<string>;
}

export interface PlaybackRenderingMountOptions<TTexture = unknown> {
  readonly floor: MissionFloor;
  readonly light: MissionLight;
  readonly textures?: ReadonlyMap<string, TTexture>;
}

export interface PlaybackRendering<TModel = unknown, TTexture = unknown> {
  mount(
    state: SimulationState,
    models: ReadonlyMap<string, TModel>,
    options?: PlaybackRenderingMountOptions<TTexture>,
  ): void;
  unmount(): void;
  draw(
    state: SimulationState,
    interpolation?: Interpolation,
    events?: readonly SimulationEvent[],
  ): void;
  readonly clip: string | null;
  toScreen(position: Position): { x: number; y: number };
}

export interface PlaybackSoundMountOptions<TSound = unknown> {
  readonly sounds: ReadonlyMap<string, TSound>;
  readonly backgroundSound?: string;
  readonly failedSounds?: ReadonlySet<string>;
  readonly onLog: (entry: LogEntry) => void;
}

export interface PlaybackSound<TSound = unknown> {
  readonly muted: boolean;
  readonly started: readonly StartedSound[];
  readonly active: readonly StartedSound[];
  mount(options: PlaybackSoundMountOptions<TSound>): void;
  unmount(): void;
  update(state: SimulationState, events: readonly SimulationEvent[]): void;
  toggleMute(): void;
}

export interface PlaybackInput {
  read(): SimulationInput;
  setEnabled(enabled: boolean): void;
}

export interface FrameScheduler {
  requestFrame(callback: (timestamp: number) => void): number;
  cancelFrame(id: number): void;
  now(): number;
}

export interface PlaybackLogger {
  warn(message: string): void;
  error(message: string): void;
}

export interface StartPlaybackOptions {
  readonly seed?: number;
}

export interface PlaybackSessionOptions<
  TModel = unknown,
  TSound = unknown,
  TTexture = unknown,
> {
  readonly runner: MissionRunner;
  readonly createRendering: () => PlaybackRendering<TModel, TTexture>;
  readonly createSound: () => PlaybackSound<TSound>;
  readonly createInput: (onToggleMute: () => void) => PlaybackInput;
  readonly scheduler: FrameScheduler;
  readonly logger?: PlaybackLogger;
  readonly onOutcome?: (mission: Mission, outcome: MissionOutcome) => void;
}

/**
 * Owns live playback of a loaded Mission: frame loop, StepClock, step budget, interpolation,
 * Rendering and Sound mount/unmount lifecycle, KeyboardInput enablement, mistake logging,
 * pause/advance, restart, and outcome transitions.
 */
export interface PlaybackSession<
  TModel = unknown,
  TSound = unknown,
  TTexture = unknown,
> {
  /** True while a Mission run is active and no newer start or restart is pending. */
  readonly ready: boolean;
  readonly state: SimulationState | null;
  readonly log: readonly LogEntry[];
  readonly seed: number | null;
  readonly muted: boolean;
  readonly startedSounds: readonly StartedSound[];
  readonly activeSounds: readonly StartedSound[];
  readonly clip: string | null;
  start(
    loaded: LoadedMission<TModel, TSound, TTexture>,
    options?: StartPlaybackOptions,
  ): Promise<boolean>;
  restart(): Promise<boolean>;
  stop(): void;
  setPaused(paused: boolean): void;
  setInputBlocked(blocked: boolean): void;
  advance(steps: number): void;
  toScreen(position: Position): { x: number; y: number };
}

function formatMistake(entry: LogEntry): string {
  const subject =
    entry.object && entry.definition
      ? `${entry.object} (${entry.definition})`
      : (entry.object ?? entry.definition);
  const where = [
    subject,
    entry.line !== undefined ? `line ${entry.line}` : undefined,
  ]
    .filter(Boolean)
    .join(", ");
  if (entry.kind === "warning") {
    return where ? `Mission warning (${where}): ${entry.text}` : entry.text;
  }
  return where ? `Object Code error (${where}): ${entry.text}` : entry.text;
}

export function createPlaybackSession<
  TModel = unknown,
  TSound = unknown,
  TTexture = unknown,
>(
  options: PlaybackSessionOptions<TModel, TSound, TTexture>,
): PlaybackSession<TModel, TSound, TTexture> {
  const {
    runner,
    createRendering,
    createSound,
    createInput,
    scheduler,
    logger = console,
    onOutcome,
  } = options;

  const clock = createStepClock();
  const sound = createSound();
  let rendering: PlaybackRendering<TModel, TTexture> | undefined;
  let activeMission: LoadedMission<TModel, TSound, TTexture> | undefined;
  let sessionToken = 0;
  let startedToken = 0;
  let frameId: number | undefined;
  let previousTimestamp: number | undefined;
  let previousState: SimulationState | undefined;
  let paused = false;
  let inputBlocked = false;
  let runtimeLog: LogEntry[] = [];
  let reportedFinished = false;

  const input = createInput(() => sound.toggleMute());

  function isReady(): boolean {
    return runner.running && startedToken === sessionToken;
  }

  function isPlaying(): boolean {
    return isReady() && runner.state.outcome.status === "running";
  }

  function syncInput(): void {
    input.setEnabled(isPlaying() && !inputBlocked);
  }

  function logMistakes(entries: readonly LogEntry[]): void {
    for (const entry of entries) {
      if (entry.kind === "error") {
        logger.error(formatMistake(entry));
      } else if (entry.kind === "warning") {
        logger.warn(formatMistake(entry));
      }
    }
  }

  function stopLoop(): void {
    if (frameId !== undefined) {
      scheduler.cancelFrame(frameId);
      frameId = undefined;
    }
    previousTimestamp = undefined;
  }

  function syncOutcome(): void {
    if (!activeMission || !runner.running) return;
    const { outcome } = runner.state;
    if (outcome.status === "running" || reportedFinished) return;
    reportedFinished = true;
    syncInput();
    onOutcome?.(activeMission.mission, outcome);
  }

  function stepOnce(): readonly SimulationEvent[] {
    previousState = runner.state;
    const result = runner.step(input.read());
    logMistakes(result.log);
    return result.events;
  }

  function stepWithinBudget(steps: number): SimulationEvent[] {
    if (paused || steps <= 0) return [];
    const startedAt = scheduler.now();
    const events: SimulationEvent[] = [];
    for (let i = 0; i < steps; i++) {
      events.push(...stepOnce());
      if (runner.state.outcome.status !== "running") break;
      if (i + 1 < steps && scheduler.now() - startedAt >= MAX_FRAME_STEP_MS) {
        break;
      }
    }
    return events;
  }

  function scheduleNextFrame(): void {
    if (frameId !== undefined) return;
    frameId = scheduler.requestFrame(frame);
  }

  function frame(now: number): void {
    frameId = undefined;
    const token = sessionToken;
    if (!isReady() || !rendering) return;
    if (paused || runner.state.outcome.status !== "running") {
      previousTimestamp = now;
      rendering.draw(runner.state);
      scheduleNextFrame();
      return;
    }
    const steps = clock.stepsDue((now - (previousTimestamp ?? now)) / 1000);
    previousTimestamp = now;
    const events = stepWithinBudget(steps);
    const finished = runner.state.outcome.status !== "running";
    rendering.draw(
      runner.state,
      !finished && previousState
        ? { previous: previousState, alpha: clock.fraction }
        : undefined,
      events,
    );
    sound.update(runner.state, events);
    if (finished) syncOutcome();
    if (token === sessionToken && isReady()) {
      scheduleNextFrame();
    }
  }

  async function beginRun(
    loaded: LoadedMission<TModel, TSound, TTexture>,
    seed: number | undefined,
  ): Promise<boolean> {
    const token = ++sessionToken;
    stopLoop();
    sound.unmount();
    syncInput();

    const initialLog = loaded.loadLog ?? loaded.warnings ?? [];
    let started: boolean;
    try {
      started = await runner.start(loaded.mission, {
        seed,
        initialLog,
      });
    } catch (error) {
      if (token === sessionToken) stop();
      throw error;
    }
    if (!started || token !== sessionToken) {
      return false;
    }

    activeMission = loaded;
    clock.reset();
    runtimeLog = [];
    reportedFinished = false;
    logMistakes(loaded.warnings ?? []);
    logMistakes(runner.log.slice(initialLog.length));

    rendering ??= createRendering();
    rendering.mount(runner.state, loaded.models, {
      floor: loaded.mission.floor,
      light: loaded.mission.light,
      ...(loaded.textures !== undefined ? { textures: loaded.textures } : {}),
    });

    sound.mount({
      sounds: loaded.sounds,
      ...(loaded.mission.backgroundSound !== undefined
        ? { backgroundSound: loaded.mission.backgroundSound }
        : {}),
      ...(loaded.failedSounds !== undefined
        ? { failedSounds: loaded.failedSounds }
        : {}),
      onLog(entry) {
        if (token === sessionToken) runtimeLog.push(entry);
      },
    });

    startedToken = token;
    previousState = runner.state;
    rendering.draw(runner.state);
    sound.update(runner.state, []);

    const { outcome } = runner.state;
    if (outcome.status !== "running") {
      reportedFinished = true;
    }
    syncInput();
    onOutcome?.(loaded.mission, outcome);
    if (token === sessionToken && isReady()) {
      scheduleNextFrame();
    }
    return true;
  }

  function stop(): void {
    sessionToken += 1;
    stopLoop();
    runner.stop();
    activeMission = undefined;
    runtimeLog = [];
    previousState = undefined;
    reportedFinished = false;
    rendering?.unmount();
    sound.unmount();
    syncInput();
  }

  syncInput();

  return {
    get ready() {
      return isReady();
    },
    get state() {
      return runner.running ? runner.state : null;
    },
    get log() {
      return [...runner.log, ...runtimeLog];
    },
    get seed() {
      return runner.seed;
    },
    get muted() {
      return sound.muted;
    },
    get startedSounds() {
      return sound.started;
    },
    get activeSounds() {
      return sound.active;
    },
    get clip() {
      return rendering?.clip ?? null;
    },
    start(loaded, startOptions) {
      return beginRun(loaded, startOptions?.seed);
    },
    restart() {
      if (!activeMission) return Promise.resolve(false);
      return beginRun(activeMission, undefined);
    },
    stop,
    setPaused(next) {
      paused = next;
    },
    setInputBlocked(blocked) {
      inputBlocked = blocked;
      syncInput();
    },
    advance(steps) {
      if (!isReady() || !rendering) {
        throw new Error("No Mission is currently playing");
      }
      const events: SimulationEvent[] = [];
      for (let i = 0; i < steps; i++) {
        if (runner.state.outcome.status !== "running") break;
        events.push(...stepOnce());
      }
      rendering.draw(runner.state, undefined, events);
      sound.update(runner.state, events);
      syncOutcome();
    },
    toScreen(position) {
      if (!rendering) throw new Error("No Mission is currently playing");
      return rendering.toScreen(position);
    },
  };
}
