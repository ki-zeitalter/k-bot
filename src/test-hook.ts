import type { Position, SimulationState } from "./simulation/index.ts";
import type { StartedSound } from "./sound/types.ts";

/**
 * Lets browser tests and agents observe and control the running app.
 * Open the app with `?paused` to stay at the initial state until `advance` is called.
 */
export interface TestHook {
  /** True once every asset has loaded or failed and the game has started. */
  readonly ready: boolean;
  readonly state: SimulationState;
  /** Whether Sound is currently muted. */
  readonly muted: boolean;
  /** Sounds that Sound has started so far, in order. */
  readonly startedSounds: readonly StartedSound[];
  /** Name of the animation clip currently playing, or null when the model holds a still pose. */
  readonly clip: string | null;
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
