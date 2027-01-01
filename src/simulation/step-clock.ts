export const STEPS_PER_SECOND = 60;

/** Longer frames, for example on a slow PC or after the tab was in the background, are cut off here. */
const MAX_FRAME_SECONDS = 0.25;
const MAX_PENDING_STEPS = MAX_FRAME_SECONDS * STEPS_PER_SECOND;

/** Turns the uneven time between frames into a number of fixed Simulation Steps. */
export interface StepClock {
  /** Returns how many Simulation Steps to advance, dropping uncatchable time rather than skipping steps. */
  stepsDue(elapsedSeconds: number): number;
  /** Fraction in [0, 1) of the next Simulation Step that has elapsed, for Rendering interpolation. */
  readonly fraction: number;
  /** Clears any leftover fractional time, e.g. when starting or restarting a Mission. */
  reset(): void;
}

export function createStepClock(): StepClock {
  let pending = 0;
  return {
    stepsDue(elapsedSeconds) {
      if (elapsedSeconds <= 0 || !Number.isFinite(elapsedSeconds)) return 0;
      pending = Math.min(
        pending + elapsedSeconds * STEPS_PER_SECOND,
        MAX_PENDING_STEPS,
      );
      const steps = Math.floor(pending);
      pending -= steps;
      return steps;
    },
    get fraction() {
      return pending;
    },
    reset() {
      pending = 0;
    },
  };
}
