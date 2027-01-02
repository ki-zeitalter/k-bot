import type { Texture } from "three";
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
} from "./playback.ts";

export type LoadedBrowserMission = LoadedMission<
  LoadedModel,
  AudioBuffer,
  Texture
>;

export type BrowserPlaybackSession = PlaybackSession<
  LoadedModel,
  AudioBuffer,
  Texture
>;

interface SharedBrowserPlaybackOptions {
  readonly runner?: MissionRunner;
  readonly createSound?: () => PlaybackSound<AudioBuffer>;
  readonly createInput?: (onToggleMute: () => void) => PlaybackInput;
  readonly scheduler?: FrameScheduler;
  readonly logger?: PlaybackLogger;
  readonly onOutcome?: (mission: Mission, outcome: MissionOutcome) => void;
}

export type BrowserPlaybackSessionOptions = SharedBrowserPlaybackOptions &
  (
    | {
        readonly canvas: HTMLCanvasElement;
        readonly createRendering?: () => PlaybackRendering<
          LoadedModel,
          Texture
        >;
      }
    | {
        readonly canvas?: HTMLCanvasElement;
        readonly createRendering: () => PlaybackRendering<LoadedModel, Texture>;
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
  return createPlaybackSession<LoadedModel, AudioBuffer, Texture>({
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
      (() => createSound({ catalog: assetCatalog }, window)),
    createInput:
      options.createInput ??
      ((onToggleMute) => createKeyboardInput(window, onToggleMute)),
    scheduler: options.scheduler ?? browserFrameScheduler,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.onOutcome ? { onOutcome: options.onOutcome } : {}),
  });
}
