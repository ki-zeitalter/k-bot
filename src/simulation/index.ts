import {
  ANDROID_DEFINITION_ID,
  definitionFor,
  type Bounds,
  type Direction,
  type Mission,
  type ObjectInstance,
  type PartLight,
  type Position,
  type PropertyValue,
} from "./mission.ts";
import { createRandom } from "./random.ts";
import { STEPS_PER_SECOND } from "./step-clock.ts";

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

/** Meters per second; 1 unit is 1 m. */
const SPEED = 2;
const RUN_SPEED = 5;
const JUMP_HEIGHT = 1.5;
const JUMP_STEPS = Math.round(0.6 * STEPS_PER_SECOND);

export type Movement = "standing" | "walking" | "running";

export interface PartState {
  readonly name: string;
  /** Position relative to its object, in meters. */
  readonly position: Position;
  /** Rotation around the vertical axis relative to its object, in degrees. 0 faces +Z, 90 faces +X. */
  readonly rotation: number;
  readonly model: string | null;
  readonly light: PartLight | null;
}

export interface ObjectState {
  readonly id: string;
  readonly definition: string;
  readonly name: string;
  readonly tags: readonly string[];
  readonly position: Position;
  /** Rotation around the vertical axis, in degrees. 0 faces +Z, 90 faces +X. */
  readonly rotation: number;
  readonly visible: boolean;
  readonly parts: Readonly<Record<string, PartState>>;
  readonly properties: Readonly<Record<string, PropertyValue>>;
  readonly available: Readonly<Record<string, boolean>>;
}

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

export type MissionOutcome =
  | { readonly status: "running" }
  | { readonly status: "solved" }
  | { readonly status: "failed"; readonly reason: string };

export interface SimulationState {
  readonly step: number;
  readonly bounds: Bounds;
  readonly outcome: MissionOutcome;
  readonly android: AndroidState;
  readonly objects: readonly ObjectState[];
  /** Internal state of the Simulation's random number generator, kept in plain data. */
  readonly randomState: number;
}

export interface LandingEvent {
  readonly type: "landing";
  readonly position: Position;
}

/** Something that happened during a Simulation Step, reported for Rendering and Sound. */
export type SimulationEvent = LandingEvent;

export interface ActionCallInput {
  readonly caller: string;
  readonly target: string;
  readonly action: string;
  readonly values?: Readonly<Record<string, unknown>>;
}

/** Plain-data inputs for one Simulation Step: player movement and external action calls. */
export interface SimulationInput {
  readonly x: number;
  readonly z: number;
  readonly run: boolean;
  readonly jump: boolean;
  readonly actionCalls?: readonly ActionCallInput[];
}

export interface Simulation {
  readonly state: SimulationState;
  /** Advances the Simulation by one Simulation Step and reports any Simulation Events. */
  step(input: SimulationInput): readonly SimulationEvent[];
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

function buildObjectState(
  mission: Mission,
  instance: ObjectInstance,
  positionOverride?: Position,
): ObjectState {
  const definition = definitionFor(mission, instance.definition);
  const parts: Record<string, PartState> = {};
  if (definition) {
    for (const [partName, partDef] of Object.entries(definition.parts)) {
      parts[partName] = {
        name: partName,
        position: { ...partDef.position },
        rotation: partDef.rotation,
        model: partDef.model,
        light: partDef.light ? { ...partDef.light } : null,
      };
    }
  }
  return {
    id: instance.id,
    definition: instance.definition,
    name: instance.name,
    tags: [...instance.tags],
    position: positionOverride
      ? { ...positionOverride }
      : { ...instance.position },
    rotation: instance.rotation,
    visible: instance.visible,
    parts,
    properties: { ...instance.properties },
    available: { ...instance.available },
  };
}

function initialState(
  mission: Mission,
  randomState: number,
): {
  state: SimulationState;
  androidIndex: number;
} {
  const androidIndex = mission.objects.findIndex(
    (obj) => obj.definition === ANDROID_DEFINITION_ID,
  );
  if (androidIndex < 0) {
    throw new Error(
      `Mission "${mission.id}" has no "${ANDROID_DEFINITION_ID}" instance`,
    );
  }
  const androidInstance = mission.objects[androidIndex]!;
  const androidPosition = clampToBounds(
    { x: androidInstance.position.x, y: 0, z: androidInstance.position.z },
    mission.bounds,
  );
  const facing = facingFromDegrees(androidInstance.rotation);

  const objects = mission.objects.map((instance, index) =>
    buildObjectState(
      mission,
      instance,
      index === androidIndex ? androidPosition : undefined,
    ),
  );

  return {
    androidIndex,
    state: {
      step: 0,
      bounds: { ...mission.bounds },
      outcome: { status: "running" },
      android: {
        id: androidInstance.id,
        position: androidPosition,
        facing,
        movement: "standing",
        distance: 0,
      },
      objects,
      randomState,
    },
  };
}

export function createSimulation(mission: Mission, seed: number): Simulation {
  const random = createRandom(seed);
  const initial = initialState(mission, random.state);
  let state: SimulationState = initial.state;
  const { androidIndex } = initial;
  let jumpStep = 0;

  return {
    get state() {
      return state;
    },
    step(input) {
      if (state.outcome.status !== "running") return [];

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

      const prevAndroid = state.android;
      const x = clamp(
        prevAndroid.position.x + input.x * stepDistance,
        state.bounds.minX,
        state.bounds.maxX,
      );
      const z = clamp(
        prevAndroid.position.z + input.z * stepDistance,
        state.bounds.minZ,
        state.bounds.maxZ,
      );
      const { facing, movement, moved } = stepMovement(
        x - prevAndroid.position.x,
        z - prevAndroid.position.z,
        input.run,
        prevAndroid.facing,
      );
      const position: Position = { x, y, z };
      const android: AndroidState = {
        id: prevAndroid.id,
        position,
        facing,
        movement,
        distance: prevAndroid.distance + moved,
      };

      const objects = state.objects.slice();
      const prevAndroidObject = objects[androidIndex]!;
      objects[androidIndex] = {
        ...prevAndroidObject,
        position,
        rotation: degreesFromFacing(facing),
      };

      state = {
        ...state,
        step: state.step + 1,
        android,
        objects,
        randomState: random.state,
      };
      return landed ? [{ type: "landing", position }] : [];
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
