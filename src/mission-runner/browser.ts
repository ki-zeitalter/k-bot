import { assetCatalog, type AssetEntry } from "../asset-catalog/index.ts";
import { createKeyboardInput } from "../input/index.ts";
import { loadBrowserQuickJsWasm } from "../object-code/browser-wasm.ts";
import { createRendering, type LoadedModel } from "../rendering/index.ts";
import type { Mission, MissionOutcome } from "../simulation/index.ts";
import { createSound } from "../sound/index.ts";
import { createMissionRunner, type MissionRunner } from "./index.ts";
import {
  createPlaybackSession,
  type FrameScheduler,
  type LoadedMission,
  type PlaybackInput,
  type PlaybackLogger,
  type PlaybackRendering,
  type PlaybackSession,
  type PlaybackSound,
  type PlaybackSoundOptions,
} from "./playback.ts";

export {
  createPlaybackSession,
  MAX_FRAME_STEP_MS,
  type FrameScheduler,
  type LoadedMission,
  type PlaybackInput,
  type PlaybackLogger,
  type PlaybackRendering,
  type PlaybackSession,
  type PlaybackSessionOptions,
  type PlaybackSound,
  type PlaybackSoundOptions,
  type StartPlaybackOptions,
} from "./playback.ts";

export type LoadedBrowserMission = LoadedMission<LoadedModel, AudioBuffer>;

export type BrowserPlaybackSession = PlaybackSession<LoadedModel, AudioBuffer>;

export interface BrowserPlaybackSessionOptions {
  readonly canvas: HTMLCanvasElement;
  readonly target?: Window;
  readonly catalog?: ReadonlyMap<string, AssetEntry>;
  readonly runner?: MissionRunner;
  readonly createRendering?: () => PlaybackRendering<LoadedModel>;
  readonly createSound?: (
    options: PlaybackSoundOptions<AudioBuffer>,
  ) => PlaybackSound;
  readonly createInput?: (onToggleMute: () => void) => PlaybackInput;
  readonly scheduler?: FrameScheduler;
  readonly logger?: PlaybackLogger;
  readonly onOutcome?: (mission: Mission, outcome: MissionOutcome) => void;
}

function createBrowserFrameScheduler(target: Window): FrameScheduler {
  return {
    requestFrame: (callback) => target.requestAnimationFrame(callback),
    cancelFrame: (id) => target.cancelAnimationFrame(id),
    now: () => target.performance.now(),
  };
}

/**
 * Browser playback session shared by the game's page and the Mission Editor (ADR 0017).
 * Defaults to the real browser adapters while accepting overrides at each seam.
 */
export function createBrowserPlaybackSession(
  options: BrowserPlaybackSessionOptions,
): BrowserPlaybackSession {
  const target = options.target ?? window;
  const catalog = options.catalog ?? assetCatalog;

  return createPlaybackSession<LoadedModel, AudioBuffer>({
    runner:
      options.runner ?? createMissionRunner({ wasm: loadBrowserQuickJsWasm }),
    createRendering:
      options.createRendering ?? (() => createRendering(options.canvas)),
    createSound:
      options.createSound ??
      ((soundOptions) => createSound({ ...soundOptions, catalog }, target)),
    createInput:
      options.createInput ??
      ((onToggleMute) => createKeyboardInput(target, onToggleMute)),
    scheduler: options.scheduler ?? createBrowserFrameScheduler(target),
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.onOutcome ? { onOutcome: options.onOutcome } : {}),
  });
}
