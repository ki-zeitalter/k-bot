import { assetCatalog } from "../asset-catalog/index.ts";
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

export type LoadedBrowserMission = LoadedMission<LoadedModel, AudioBuffer>;

export type BrowserPlaybackSession = PlaybackSession<LoadedModel, AudioBuffer>;

interface SharedBrowserPlaybackOptions {
  readonly runner?: MissionRunner;
  readonly createSound?: (
    options: PlaybackSoundOptions<AudioBuffer>,
  ) => PlaybackSound;
  readonly createInput?: (onToggleMute: () => void) => PlaybackInput;
  readonly scheduler?: FrameScheduler;
  readonly logger?: PlaybackLogger;
  readonly onOutcome?: (mission: Mission, outcome: MissionOutcome) => void;
}

export type BrowserPlaybackSessionOptions = SharedBrowserPlaybackOptions &
  (
    | {
        readonly canvas: HTMLCanvasElement;
        readonly createRendering?: () => PlaybackRendering<LoadedModel>;
      }
    | {
        readonly canvas?: HTMLCanvasElement;
        readonly createRendering: () => PlaybackRendering<LoadedModel>;
      }
  );

const browserFrameScheduler: FrameScheduler = {
  requestFrame: (callback) => window.requestAnimationFrame(callback),
  cancelFrame: (id) => window.cancelAnimationFrame(id),
  now: () => performance.now(),
};

/**
 * Browser playback session shared by the game's page and the Mission Editor (ADR 0017).
 * Defaults to the real browser adapters while accepting optional overrides at each seam.
 */
export function createBrowserPlaybackSession(
  options: BrowserPlaybackSessionOptions,
): BrowserPlaybackSession {
  return createPlaybackSession<LoadedModel, AudioBuffer>({
    runner:
      options.runner ?? createMissionRunner({ wasm: loadBrowserQuickJsWasm }),
    createRendering:
      options.createRendering ??
      (() => {
        if (!options.canvas) {
          throw new Error("A canvas or createRendering adapter is required");
        }
        return createRendering(options.canvas);
      }),
    createSound:
      options.createSound ??
      ((soundOptions) =>
        createSound({ ...soundOptions, catalog: assetCatalog }, window)),
    createInput:
      options.createInput ??
      ((onToggleMute) => createKeyboardInput(window, onToggleMute)),
    scheduler: options.scheduler ?? browserFrameScheduler,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.onOutcome ? { onOutcome: options.onOutcome } : {}),
  });
}
