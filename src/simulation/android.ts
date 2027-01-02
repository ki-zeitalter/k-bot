import {
  ANDROID_DEFINITION_ID,
  type Bounds,
  type Direction,
  type Mission,
  type Position,
} from "./mission.ts";
import { STEPS_PER_SECOND } from "./step-clock.ts";

/** Meters per second; 1 unit is 1 m. */
const SPEED = 2;
const RUN_SPEED = 5;
const JUMP_HEIGHT = 1.5;
const JUMP_STEPS = Math.round(0.6 * STEPS_PER_SECOND);

export type Movement = "standing" | "walking" | "running";

export interface AndroidState {
  readonly id: string;
  readonly position: Position;
  /** Direction on the ground that the android faces. */
  readonly facing: Direction;
  /** Whether the android is standing, walking or running on the current Simulation Step. */
  readonly movement: Movement;
  /** Horizontal distance moved in meters since start. */
  readonly distance: number;
}

export interface LandingEvent {
  readonly type: "landing";
  readonly position: Position;
}

export interface AndroidMoveInput {
  readonly x: number;
  readonly z: number;
  readonly run: boolean;
  readonly jump: boolean;
}

export interface AndroidStepResult {
  readonly state: AndroidState;
  /** Rotation around the vertical axis, in degrees. 0 faces +Z, 90 faces +X. */
  readonly rotation: number;
  readonly events: readonly LandingEvent[];
}

export interface AndroidMovement {
  readonly state: AndroidState;
  step(input: AndroidMoveInput): AndroidStepResult;
}

function cleanZero(value: number): number {
  return Math.abs(value) < 1e-12 ? 0 : value + 0;
}

/** Rotation 0° faces +Z, 90° faces +X. */
function facingFromDegrees(degrees: number): Direction {
  const radians = (degrees * Math.PI) / 180;
  return {
    x: cleanZero(Math.sin(radians)),
    z: cleanZero(Math.cos(radians)),
  };
}

function degreesFromFacing(facing: Direction): number {
  return cleanZero((Math.atan2(facing.x, facing.z) * 180) / Math.PI);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampToBounds(position: Position, bounds: Bounds): Position {
  return {
    x: clamp(position.x, bounds.minX, bounds.maxX),
    y: position.y,
    z: clamp(position.z, bounds.minZ, bounds.maxZ),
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

export function createAndroidMovement(mission: Mission): AndroidMovement {
  const androidInstance = mission.objects.find(
    (obj) => obj.definition === ANDROID_DEFINITION_ID,
  );
  if (!androidInstance) {
    throw new Error(
      `Mission "${mission.id}" has no "${ANDROID_DEFINITION_ID}" instance`,
    );
  }

  const bounds = mission.bounds;
  const initialPosition = clampToBounds(
    { x: androidInstance.position.x, y: 0, z: androidInstance.position.z },
    bounds,
  );
  let currentAndroid: AndroidState = {
    id: androidInstance.id,
    position: initialPosition,
    facing: facingFromDegrees(androidInstance.rotation),
    movement: "standing",
    distance: 0,
  };
  let jumpStep = 0;

  return {
    get state() {
      return currentAndroid;
    },
    step(input) {
      const speed = input.run ? RUN_SPEED : SPEED;
      // An input longer than 1, such as a diagonal one, must not make the android faster.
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

      const prevAndroid = currentAndroid;
      const x = clamp(
        prevAndroid.position.x + input.x * stepDistance,
        bounds.minX,
        bounds.maxX,
      );
      const z = clamp(
        prevAndroid.position.z + input.z * stepDistance,
        bounds.minZ,
        bounds.maxZ,
      );
      const { facing, movement, moved } = stepMovement(
        x - prevAndroid.position.x,
        z - prevAndroid.position.z,
        input.run,
        prevAndroid.facing,
      );
      const position: Position = { x, y, z };
      currentAndroid = {
        id: prevAndroid.id,
        position,
        facing,
        movement,
        distance: prevAndroid.distance + moved,
      };

      return {
        state: currentAndroid,
        rotation: degreesFromFacing(facing),
        events: landed ? [{ type: "landing", position }] : [],
      };
    },
  };
}
