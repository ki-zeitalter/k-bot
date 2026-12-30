import { STEPS_PER_SECOND } from "./step-clock.ts";

export { createStepClock, type StepClock } from "./step-clock.ts";

/** The ground is a square around the origin; this is the distance in meters from its center to each edge. */
export const GROUND_EXTENT = 10;

/** Meters per second; 1 unit is 1 m. */
const SPEED = 2;
const RUN_SPEED = 5;
const JUMP_HEIGHT = 1.5;
const JUMP_STEPS = Math.round(0.6 * STEPS_PER_SECOND);

export interface Position {
  readonly x: number;
  /** Height above the ground in meters, pointing up. */
  readonly y: number;
  readonly z: number;
}

export interface SimulationState {
  readonly object: Position;
}

export interface LandingEvent {
  readonly type: "landing";
  readonly position: Position;
}

/** Something that happened during a Simulation Step, reported for Rendering and Sound. */
export type SimulationEvent = LandingEvent;

/** The direction to move in along the x and z axes of the ground, and whether to run, jump or reset. */
export interface SimulationInput {
  readonly x: number;
  readonly z: number;
  readonly run: boolean;
  readonly jump: boolean;
  readonly reset: boolean;
}

export interface Simulation {
  readonly state: SimulationState;
  /** Advances the Simulation by one Simulation Step and reports any Simulation Events. */
  step(input: SimulationInput): readonly SimulationEvent[];
}

export function createSimulation(): Simulation {
  let state: SimulationState = { object: { x: 0, y: 0, z: 0 } };
  let jumpStep = 0;

  return {
    get state() {
      return state;
    },
    step(input) {
      if (input.reset) {
        jumpStep = 0;
        state = { object: { x: 0, y: 0, z: 0 } };
        return [];
      }
      const speed = input.run ? RUN_SPEED : SPEED;
      // An input longer than 1, such as a diagonal one, must not make the object faster.
      const distance =
        speed / STEPS_PER_SECOND / Math.max(1, Math.hypot(input.x, input.z));
      if (input.jump && jumpStep === 0) jumpStep = 1;
      let y = 0;
      let landed = false;
      if (jumpStep > 0) {
        // Constant-gravity parabola from 0 back to 0 in JUMP_STEPS, peaking at JUMP_HEIGHT.
        const progress = jumpStep / JUMP_STEPS;
        y = 4 * JUMP_HEIGHT * progress * (1 - progress);
        if (jumpStep < JUMP_STEPS) {
          jumpStep += 1;
        } else {
          jumpStep = 0;
          landed = true;
        }
      }
      const object: Position = {
        x: keepOnGround(state.object.x + input.x * distance),
        y,
        z: keepOnGround(state.object.z + input.z * distance),
      };
      state = { object };
      return landed ? [{ type: "landing", position: object }] : [];
    },
  };
}

function keepOnGround(coordinate: number): number {
  return Math.min(GROUND_EXTENT, Math.max(-GROUND_EXTENT, coordinate));
}
