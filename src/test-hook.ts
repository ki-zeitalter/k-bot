import type { SimulationState } from "./simulation/index.ts";

/**
 * Lets browser tests and agents observe and control the running app.
 * Open the app with `?paused` to stay at the initial state until `advance` is called.
 */
export interface TestHook {
  readonly state: SimulationState;
  /** Stops the frame loop from advancing the Simulation. Rendering goes on. */
  pause(): void;
  /** Advances by exactly this many Simulation Steps while paused, using the keys held down now, and draws. */
  advance(steps: number): void;
}

declare global {
  interface Window {
    /** Only in the dev server and in the test build (`npm run build:test`). */
    testHook?: TestHook;
  }
}
