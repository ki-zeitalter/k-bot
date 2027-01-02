import {
  createAndroidMovement,
  type AndroidMoveInput,
  type AndroidState,
  type LandingEvent,
} from "./android.ts";
import {
  type Bounds,
  type LogEntry,
  type Mission,
  type Position,
} from "./mission.ts";
import { createMovementTracker } from "./movements.ts";
import {
  MISSION_STARTED,
  type ActivePartMovement,
  type ActiveWait,
  type ObjectCodeHost,
  type ObjectCodeRunner,
  type QueueItem,
  type Waiter,
} from "./object-code.ts";
import { createObjectStore, type ObjectState } from "./object-store.ts";
import { createRandom } from "./random.ts";
import { createScheduler, type ActionCallInput } from "./scheduler.ts";
import { STEPS_PER_SECOND } from "./step-clock.ts";
import { createLogCollector } from "./step-log.ts";

export {
  type AndroidState,
  type LandingEvent,
  type Movement,
} from "./android.ts";
export {
  ANDROID_DEFINITION,
  ANDROID_DEFINITION_ID,
  DEFAULT_FLOOR_TYPE_ID,
  DEFAULT_MISSION_LIGHT,
  FLOOR_TYPES,
  KNOWN_FLOOR_TYPES,
  definitionFor,
  isTileInBounds,
  resolveFloorType,
  type ActionDeclaration,
  type AmbientLightSpec,
  type Bounds,
  type DefinitionOrigin,
  type Direction,
  type FloorTile,
  type FloorType,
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
export { lerpPosition } from "./movements.ts";
export {
  ACTION_PERFORMED,
  ACTION_REFUSED,
  MISSION_STARTED,
  OBJECT_INTERFACE_NAMES,
  PREDEFINED_OBJECT_EVENTS,
  type ActionCallOutcome,
  type ActivePartMove,
  type ActivePartMovement,
  type ActivePartTurn,
  type ActiveWait,
  type ObjectActionCall,
  type ObjectCodeErrorOptions,
  type ObjectCodeHost,
  type ObjectCodeRunner,
  type PartialPosition,
  type QueueItem,
  type QueuedActionCall,
  type QueuedObjectEvent,
  type QueuedResume,
  type Waiter,
} from "./object-code.ts";
export { type ObjectState, type PartState } from "./object-store.ts";
export { createRandom, type RandomGenerator } from "./random.ts";
export { type ActionCallInput } from "./scheduler.ts";
export {
  createStepClock,
  STEPS_PER_SECOND,
  type StepClock,
} from "./step-clock.ts";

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
  /** Pending events, action calls and wait resumes for the next Simulation Step. */
  readonly queue: readonly QueueItem[];
  /** Active Part movements in progress, kept in plain data. */
  readonly movements: readonly ActivePartMovement[];
  /** Active waiting times in progress, kept in plain data. */
  readonly waits: readonly ActiveWait[];
  /** Active Routine id per object id, kept in plain data. */
  readonly routines: Readonly<Record<string, number>>;
  /** Objects whose Object Code was switched off (endless loop or out of memory). */
  readonly disabledObjects: readonly string[];
  /** Final states of objects removed by `self.remove()`, kept in plain data for Save/Load and late references. */
  readonly removedObjects: readonly ObjectState[];
  readonly nextWaitId: number;
  readonly nextRoutineId: number;
}

export interface SoundEvent {
  readonly type: "sound";
  readonly object: string;
  readonly asset: string;
  readonly position: Position;
}

export interface AnimationEvent {
  readonly type: "animation";
  readonly object: string;
  readonly clip: string;
  readonly step: number;
}

/** Something that happened during a Simulation Step, reported for Rendering and Sound. */
export type SimulationEvent = LandingEvent | SoundEvent | AnimationEvent;

/** Plain-data inputs for one Simulation Step: player movement and external action calls. */
export interface SimulationInput extends AndroidMoveInput {
  readonly actionCalls?: readonly ActionCallInput[];
}

export interface SimulationStepResult {
  readonly events: readonly SimulationEvent[];
  readonly log: readonly LogEntry[];
}

export interface Simulation {
  readonly state: SimulationState;
  /** Log entries produced while initializing Object Code at step 0. */
  readonly initialLog: readonly LogEntry[];
  /** Advances the Simulation by one Simulation Step and reports Simulation Events and log entries. */
  step(input: SimulationInput): SimulationStepResult;
  /** Disposes the Object Code runner owned by this Simulation, if any. */
  dispose(): void;
}

export function createSimulation(
  mission: Mission,
  seed: number,
  codeRunner?: ObjectCodeRunner,
): Simulation {
  const random = createRandom(seed);
  const android = createAndroidMovement(mission);
  const objects = createObjectStore(
    mission,
    android.state.id,
    android.state.position,
  );
  const movements = createMovementTracker(objects);
  const scheduler = createScheduler(objects, codeRunner);
  const stepLog = createLogCollector((objectId) =>
    objects.definitionOf(objectId),
  );
  const pendingEvents: SimulationEvent[] = [];

  let outcome: MissionOutcome = { status: "running" };
  let stepNumber = 0;

  function cancelWaitsAndMovements(
    predicate: (entry: Waiter) => boolean,
  ): void {
    const cancelled = [
      ...movements.cancelMatching(predicate),
      ...scheduler.cancelMatchingResumes(predicate),
    ];
    if (cancelled.length > 0) codeRunner?.cancelWaits(cancelled);
  }

  function cleanupObjectActivity(objectId: string): void {
    const cancelled = [
      ...movements.cancelMatching((entry) => entry.objectId === objectId),
      ...scheduler.clearObjectAndCancelResumes(objectId),
    ];
    if (cancelled.length > 0) codeRunner?.cancelWaits(cancelled);
  }

  function disableObject(objectId: string): void {
    if (!objects.disableObject(objectId)) return;
    cleanupObjectActivity(objectId);
    codeRunner?.disableObject(objectId);
  }

  function finishMission(
    objectId: string,
    nextOutcome: Exclude<MissionOutcome, { status: "running" }>,
    text: string,
  ): void {
    if (objects.isInactive(objectId) || outcome.status !== "running") return;
    outcome = nextOutcome;
    stepLog.record(stepNumber, "info", text, { object: objectId });
  }

  const host: ObjectCodeHost = {
    registerListener(objectId, objectEvent, selfOnly) {
      scheduler.registerListener(objectId, objectEvent, selfOnly);
    },

    sendObjectEvent(senderId, name, values) {
      scheduler.enqueueObjectEvent(senderId, name, values, stepNumber, stepLog);
    },

    callObjectAction(call) {
      scheduler.enqueueActionCall(call, stepNumber, stepLog);
    },

    setActionAvailable(objectId, action, available) {
      return objects.setActionAvailable(objectId, action, available);
    },

    isActionAvailable(objectId, action) {
      return objects.isActionAvailable(objectId, action);
    },

    getObjectPosition(objectId) {
      return objects.lookup(objectId)?.position;
    },

    getObjectRotation(objectId) {
      return objects.lookup(objectId)?.rotation;
    },

    getObjectVisible(objectId) {
      return objects.lookup(objectId)?.visible;
    },

    getObjectSound(objectId) {
      return objects.lookup(objectId)?.sound;
    },

    setObjectSound(objectId, sound) {
      objects.updateObject(objectId, { sound });
    },

    playSound(objectId, asset) {
      if (objects.isInactive(objectId)) return;
      const obj = objects.lookup(objectId);
      if (!obj) return;
      pendingEvents.push({
        type: "sound",
        object: objectId,
        asset,
        position: { ...obj.position },
      });
    },

    playAnimation(objectId, clip) {
      if (objects.isInactive(objectId)) return;
      pendingEvents.push({
        type: "animation",
        object: objectId,
        clip,
        step: stepNumber,
      });
    },

    getPartPosition(objectId, partName) {
      return objects.lookup(objectId)?.parts[partName]?.position;
    },

    getPartRotation(objectId, partName) {
      return objects.lookup(objectId)?.parts[partName]?.rotation;
    },

    getPartLight(objectId, partName) {
      return objects.lookup(objectId)?.parts[partName]?.light;
    },

    setPartLight(objectId, partName, light) {
      objects.updatePart(objectId, partName, {
        light: light ? { ...light } : null,
      });
    },

    findObjectsByTag(tag) {
      return objects.findByTag(tag);
    },

    getMissionTime() {
      return stepNumber / STEPS_PER_SECOND;
    },

    solveMission(objectId) {
      finishMission(objectId, { status: "solved" }, "Mission solved");
    },

    failMission(objectId, reason) {
      finishMission(
        objectId,
        { status: "failed", reason },
        `Mission failed: ${reason}`,
      );
    },

    startWait(objectId, routineId, seconds) {
      return movements.startWait(objectId, routineId, seconds);
    },

    startPartMove(objectId, routineId, partName, partialTarget, seconds) {
      const { waitId, replaced } = movements.startPartMove(
        objectId,
        routineId,
        partName,
        partialTarget,
        seconds,
      );
      if (replaced) scheduler.queueResume(replaced, false);
      return waitId;
    },

    startPartTurn(objectId, routineId, partName, angle, seconds) {
      const { waitId, replaced } = movements.startPartTurn(
        objectId,
        routineId,
        partName,
        angle,
        seconds,
      );
      if (replaced) scheduler.queueResume(replaced, false);
      return waitId;
    },

    setObjectVisible(objectId, visible) {
      objects.updateObject(objectId, { visible });
    },

    removeObject(objectId) {
      if (!objects.removeObject(objectId)) return;
      cleanupObjectActivity(objectId);
    },

    beginRoutine(objectId) {
      const { routineId, previousRoutineId } = scheduler.beginRoutine(objectId);
      if (previousRoutineId !== undefined) {
        cancelWaitsAndMovements(
          (entry) =>
            entry.objectId === objectId &&
            entry.routineId === previousRoutineId,
        );
      }
      return routineId;
    },

    log(objectId, text, line) {
      stepLog.record(
        stepNumber,
        "code",
        text,
        line !== undefined ? { object: objectId, line } : { object: objectId },
      );
    },

    random() {
      return random.next();
    },

    reportError(objectId, text, options) {
      stepLog.record(
        stepNumber,
        "error",
        text,
        options?.line !== undefined
          ? { object: objectId, line: options.line }
          : { object: objectId },
      );
      if (options?.disable) {
        disableObject(objectId);
      }
    },
  };

  function snapshotState(): SimulationState {
    return {
      step: stepNumber,
      bounds: { ...mission.bounds },
      outcome,
      android: android.state,
      objects: objects.snapshotObjects(),
      randomState: random.state,
      queue: scheduler.snapshotQueue(),
      movements: movements.snapshotMovements(),
      waits: movements.snapshotWaits(),
      routines: scheduler.snapshotRoutines(),
      disabledObjects: objects.snapshotDisabled(),
      removedObjects: objects.snapshotRemoved(),
      nextWaitId: movements.nextWaitId,
      nextRoutineId: scheduler.nextRoutineId,
    };
  }

  // Run each instance's definition code once before "mission started".
  codeRunner?.initialize(mission, host);
  scheduler.enqueuePredefinedObjectEvent(MISSION_STARTED, null, {});

  const initialLog = stepLog.drain();
  pendingEvents.length = 0;
  let state: SimulationState = snapshotState();

  return {
    get state() {
      return state;
    },
    get initialLog() {
      return initialLog;
    },
    step(input) {
      if (outcome.status !== "running") return { events: [], log: [] };

      stepNumber += 1;
      stepLog.drain();
      pendingEvents.length = 0;
      scheduler.resetStepLimits();

      // 1. Inputs: player movement (used in phase 4) and external action calls.
      if (input.actionCalls) {
        scheduler.enqueueExternalActionCalls(input.actionCalls);
      }

      // 2. Queue from the previous step.
      scheduler.processQueue(stepNumber, stepLog);

      // 3. Movements of Parts and waiting times.
      for (const { waiter, value } of movements.advance()) {
        scheduler.queueResume(waiter, value);
      }

      // 4. The android.
      const androidStep = android.step(input);
      objects.setAndroidPose(androidStep.state.position, androidStep.rotation);

      const events = [...pendingEvents.splice(0), ...androidStep.events];
      const log = stepLog.drain();
      state = snapshotState();
      return { events, log };
    },
    dispose() {
      codeRunner?.dispose();
    },
  };
}
