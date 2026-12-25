export const STEPS_PER_SECOND = 60;

/** Longer frames, for example after the tab was in the background, are cut off here. */
const MAX_FRAME_SECONDS = 0.25;

/** Turns the uneven time between frames into a number of fixed Simulation Steps. */
export interface StepClock {
  /** Returns how many Simulation Steps to advance, and keeps the rest for the next frame. */
  stepsDue(elapsedSeconds: number): number;
}

export function createStepClock(): StepClock {
  let pending = 0;
  return {
    stepsDue(elapsedSeconds) {
      pending += Math.min(elapsedSeconds, MAX_FRAME_SECONDS) * STEPS_PER_SECOND;
      const steps = Math.floor(pending);
      pending -= steps;
      return steps;
    },
  };
}
