import { STEPS_PER_SECOND } from "./step-clock.ts";

export { createStepClock, type StepClock } from "./step-clock.ts";

/** The ground is a square around the origin; this is the distance from its center to each edge. */
export const GROUND_EXTENT = 10;

/** Units per second. */
const SPEED = 4;

export interface Position {
  readonly x: number;
  readonly z: number;
}

export interface SimulationState {
  readonly object: Position;
}

/** The direction to move in on the ground plane: x points right, z towards the viewer. */
export interface SimulationInput {
  readonly x: number;
  readonly z: number;
}

export interface Simulation {
  readonly state: SimulationState;
  /** Advances the Simulation by one Simulation Step. */
  step(input: SimulationInput): void;
}

export function createSimulation(): Simulation {
  let state: SimulationState = { object: { x: 0, z: 0 } };
  return {
    get state() {
      return state;
    },
    step(input) {
      // An input longer than 1, such as a diagonal one, must not make the object faster.
      const distance =
        SPEED / STEPS_PER_SECOND / Math.max(1, Math.hypot(input.x, input.z));
      state = {
        object: {
          x: keepOnGround(state.object.x + input.x * distance),
          z: keepOnGround(state.object.z + input.z * distance),
        },
      };
    },
  };
}

function keepOnGround(coordinate: number): number {
  return Math.min(GROUND_EXTENT, Math.max(-GROUND_EXTENT, coordinate));
}
