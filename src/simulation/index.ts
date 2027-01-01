import { STEPS_PER_SECOND } from "./step-clock.ts";
import type { Direction, Position } from "./mission.ts";

export {
  ANDROID_DEFINITION,
  ANDROID_DEFINITION_ID,
  definitionFor,
  type ActionDeclaration,
  type AmbientLightSpec,
  type Bounds,
  type DefinitionOrigin,
  type Direction,
  type FloorTile,
  type LogEntry,
  type LogKind,
  type MainLightSpec,
  type Mission,
  type MissionFloor,
  type MissionLight,
  type MissionOrigin,
  type ObjectDefinition,
  type ObjectInstance,
  type PartDefinition,
  type PartLight,
  type Position,
  type PropertyDeclaration,
  type PropertyValue,
  type ShapeDefinition,
  type ShapeKind,
  type TileRotation,
} from "./mission.ts";
export { createRandom, type RandomGenerator } from "./random.ts";
export {
  createStepClock,
  STEPS_PER_SECOND,
  type StepClock,
} from "./step-clock.ts";

/** The ground is a square around the origin; this is the distance in meters from its center to each edge. */
export const GROUND_EXTENT = 10;

/** Meters per second; 1 unit is 1 m. */
const SPEED = 2;
const RUN_SPEED = 5;
const JUMP_HEIGHT = 1.5;
const JUMP_STEPS = Math.round(0.6 * STEPS_PER_SECOND);

export type Movement = "standing" | "walking" | "running";

const INITIAL_FACING: Direction = { x: 0, z: 1 };

export interface SimulationState {
  readonly object: Position;
  /** Direction on the ground that the figure faces. Starts facing +Z. */
  readonly facing: Direction;
  /** Whether the figure is standing, walking or running on the current Simulation Step. */
  readonly movement: Movement;
  /** Horizontal distance moved in meters since start or the last reset. */
  readonly distance: number;
  /** Simulation Steps elapsed since start or the last reset. */
  readonly step: number;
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

function initialState(): SimulationState {
  return {
    object: { x: 0, y: 0, z: 0 },
    facing: INITIAL_FACING,
    movement: "standing",
    distance: 0,
    step: 0,
  };
}

export function createSimulation(): Simulation {
  let state: SimulationState = initialState();
  let jumpStep = 0;

  return {
    get state() {
      return state;
    },
    step(input) {
      if (input.reset) {
        jumpStep = 0;
        state = initialState();
        return [];
      }
      const speed = input.run ? RUN_SPEED : SPEED;
      // An input longer than 1, such as a diagonal one, must not make the object faster.
      const stepDistance =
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
      const x = keepOnGround(state.object.x + input.x * stepDistance);
      const z = keepOnGround(state.object.z + input.z * stepDistance);
      const { facing, movement, moved } = stepMovement(
        x - state.object.x,
        z - state.object.z,
        input.run,
        state.facing,
      );
      const object: Position = { x, y, z };
      state = {
        object,
        facing,
        movement,
        distance: state.distance + moved,
        step: state.step + 1,
      };
      return landed ? [{ type: "landing", position: object }] : [];
    },
  };
}

function stepMovement(
  dx: number,
  dz: number,
  run: boolean,
  previousFacing: Direction,
): { facing: Direction; movement: Movement; moved: number } {
  const moved = Math.hypot(dx, dz);
  if (moved === 0) {
    return { facing: previousFacing, movement: "standing", moved: 0 };
  }
  return {
    facing: { x: dx / moved + 0, z: dz / moved + 0 },
    movement: run ? "running" : "walking",
    moved,
  };
}

function keepOnGround(coordinate: number): number {
  return Math.min(GROUND_EXTENT, Math.max(-GROUND_EXTENT, coordinate));
}
