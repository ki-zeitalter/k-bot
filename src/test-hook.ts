import type { PageView } from "./page/types.ts";
import type {
  LogEntry,
  Position,
  SimulationState,
} from "./simulation/index.ts";
import type { StartedSound } from "./sound/types.ts";

export interface MissionSummary {
  readonly id: string;
  readonly title: string;
}

/**
 * Lets browser tests and agents observe and control the running app.
 * Open the app with `?paused` to stay at the initial state until `advance` is called.
 */
export interface TestHook {
  /** True while a Mission is loaded (playing or showing its result). */
  readonly ready: boolean;
  /** Current view of the game's page. */
  readonly view: PageView;
  /** Missions available in the list, in displayed order. */
  readonly missions: readonly MissionSummary[];
  /** Current Simulation state while playing, or null when not playing. */
  readonly state: SimulationState | null;
  /** Log entries of the current Mission run. */
  readonly log: readonly LogEntry[];
  /** Start value for random numbers used by the current run, or null when not playing. */
  readonly seed: number | null;
  /** Whether Sound is currently muted. */
  readonly muted: boolean;
  /** Sounds that Sound has started so far, in order. */
  readonly startedSounds: readonly StartedSound[];
  /** Lasting sounds currently playing (background sound and active object sounds). */
  readonly activeSounds: readonly StartedSound[];
  /** Name of the animation clip currently playing on the android, or null. */
  readonly clip: string | null;
  /**
   * Loads and starts a Mission from the list (by id or title) or a raw Mission object/JSON,
   * with an optional start value for random numbers.
   */
  startMission(
    mission: unknown,
    options?: { readonly seed?: number },
  ): Promise<void>;
  /** Stops the frame loop from advancing the Simulation. Rendering goes on. */
  pause(): void;
  /** Advances by exactly this many Simulation Steps while paused, using the keys held down now, and draws. */
  advance(steps: number): void;
  /** Where the camera shows a position of the Simulation, in CSS pixels from the top left of the window. */
  toScreen(position: Position): { x: number; y: number };
}

declare global {
  interface Window {
    /** Only in the dev server and in the test build (`npm run build:test`). */
    testHook?: TestHook;
  }
}
