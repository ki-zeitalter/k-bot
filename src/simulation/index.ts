import {
  createAndroidMovement,
  type AndroidState,
  type LandingEvent,
} from "./android.ts";
import {
  type Bounds,
  type LogEntry,
  type Mission,
  type Position,
} from "./mission.ts";
import {
  ACTION_PERFORMED,
  ACTION_REFUSED,
  MISSION_STARTED,
  PREDEFINED_OBJECT_EVENTS,
  type ActivePartMovement,
  type ActiveWait,
  type ObjectCodeHost,
  type ObjectCodeRunner,
  type PartialPosition,
  type QueueItem,
  type QueuedActionCall,
  type QueuedObjectEvent,
  type QueuedResume,
  type Waiter,
} from "./object-code.ts";
import {
  createObjectStore,
  type ObjectState,
  type PartState,
} from "./object-store.ts";
import { createRandom } from "./random.ts";
import { STEPS_PER_SECOND } from "./step-clock.ts";

export {
  type AndroidState,
  type LandingEvent,
  type Movement,
} from "./android.ts";
export {
  ANDROID_DEFINITION,
  ANDROID_DEFINITION_ID,
  KNOWN_FLOOR_TYPES,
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
export {
  createStepClock,
  STEPS_PER_SECOND,
  type StepClock,
} from "./step-clock.ts";

/** Maximum Object Events and Object Action calls one Object Instance may enqueue in a single Simulation Step (ADR 0012). */
const MAX_QUEUE_ITEMS_PER_OBJECT_PER_STEP = 100;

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

interface ListenerRegistration {
  readonly objectId: string;
  readonly objectEvent: string;
  readonly selfOnly: boolean;
}

function stepsForSeconds(seconds: number): number {
  return Math.max(1, Math.round(seconds * STEPS_PER_SECOND));
}

/** The position at the fraction `t` of the way from `start` to `target`. */
export function lerpPosition(
  start: Position,
  target: Position,
  t: number,
): Position {
  return {
    x: start.x + (target.x - start.x) * t,
    y: start.y + (target.y - start.y) * t,
    z: start.z + (target.z - start.z) * t,
  };
}

function clonePlainValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(clonePlainValue);
  return clonePlainRecord(Object.fromEntries(Object.entries(value)));
}

function clonePlainRecord(
  record: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (entry !== undefined) copy[key] = clonePlainValue(entry);
  }
  return copy;
}

function cloneQueue(items: readonly QueueItem[]): QueueItem[] {
  return items.map((item) =>
    item.kind === "event" || item.kind === "action"
      ? { ...item, values: clonePlainRecord(item.values) }
      : { ...item },
  );
}

function cloneMovements(
  items: readonly ActivePartMovement[],
): ActivePartMovement[] {
  return items.map((m) =>
    m.kind === "move"
      ? { ...m, start: { ...m.start }, target: { ...m.target } }
      : { ...m },
  );
}

function partition<T>(
  items: readonly T[],
  shouldRemove: (item: T) => boolean,
): { kept: T[]; removed: T[] } {
  const kept: T[] = [];
  const removed: T[] = [];
  for (const item of items) {
    if (shouldRemove(item)) removed.push(item);
    else kept.push(item);
  }
  return { kept, removed };
}

function cloneWaits(items: readonly ActiveWait[]): ActiveWait[] {
  return items.map((w) => ({ ...w }));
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
  let outcome: MissionOutcome = { status: "running" };
  let stepNumber = 0;

  let queue: QueueItem[] = [];
  let processingQueue: QueueItem[] = [];
  let processingCursor = 0;
  let movements: ActivePartMovement[] = [];
  let waits: ActiveWait[] = [];
  const routines: Record<string, number> = {};
  const listeners: ListenerRegistration[] = [];
  const sentCountByObject = new Map<string, number>();
  const limitLoggedObjects = new Set<string>();
  let nextWaitId = 1;
  let nextRoutineId = 1;
  let activeLog: LogEntry[] = [];
  let stepEvents: SimulationEvent[] = [];

  function removeMatchingWaitsAndMovements(
    predicate: (entry: Waiter) => boolean,
  ): number[] {
    const partitionedWaits = partition(waits, predicate);
    waits = partitionedWaits.kept;

    const partitionedMovements = partition(movements, predicate);
    movements = partitionedMovements.kept;

    const isMatchingResume = (item: QueueItem): boolean =>
      item.kind === "resume" && predicate(item);

    const partitionedQueue = partition(queue, isMatchingResume);
    queue = partitionedQueue.kept;

    const queuedWaitIds = partitionedQueue.removed.flatMap((item) =>
      item.kind === "resume" ? [item.waitId] : [],
    );
    const inFlightWaitIds = processingQueue
      .slice(processingCursor)
      .flatMap((item) =>
        isMatchingResume(item) && item.kind === "resume" ? [item.waitId] : [],
      );

    return [
      ...partitionedWaits.removed.map((entry) => entry.waitId),
      ...partitionedMovements.removed.map((entry) => entry.waitId),
      ...queuedWaitIds,
      ...inFlightWaitIds,
    ];
  }

  /** Lets waiting code go on in the next Simulation Step. */
  function queueResume(
    { waitId, objectId, routineId }: Waiter,
    value: unknown,
  ): void {
    queue.push({ kind: "resume", waitId, objectId, routineId, value });
  }

  function cleanupObjectActivity(objectId: string): void {
    delete routines[objectId];
    for (let i = listeners.length - 1; i >= 0; i--) {
      if (listeners[i]!.objectId === objectId) listeners.splice(i, 1);
    }
    const cancelled = removeMatchingWaitsAndMovements(
      (entry) => entry.objectId === objectId,
    );
    if (cancelled.length > 0) codeRunner?.cancelWaits(cancelled);
  }

  function disableObject(objectId: string): void {
    if (!objects.disableObject(objectId)) return;
    cleanupObjectActivity(objectId);
    codeRunner?.disableObject(objectId);
  }

  function consumeObjectSendBudget(objectId: string): boolean {
    const count = sentCountByObject.get(objectId) ?? 0;
    if (count >= MAX_QUEUE_ITEMS_PER_OBJECT_PER_STEP) {
      if (!limitLoggedObjects.has(objectId)) {
        limitLoggedObjects.add(objectId);
        const def = objects.definitionOf(objectId);
        activeLog.push({
          step: stepNumber,
          kind: "warning",
          text: `Object "${objectId}" exceeded the limit of ${MAX_QUEUE_ITEMS_PER_OBJECT_PER_STEP} Object Events and Object Action calls in one Simulation Step; dropping the rest`,
          object: objectId,
          ...(def ? { definition: def } : {}),
        });
      }
      return false;
    }
    sentCountByObject.set(objectId, count + 1);
    return true;
  }

  function finishMission(
    objectId: string,
    nextOutcome: Exclude<MissionOutcome, { status: "running" }>,
    text: string,
  ): void {
    if (objects.isInactive(objectId) || outcome.status !== "running") return;
    outcome = nextOutcome;
    const definition = objects.definitionOf(objectId);
    activeLog.push({
      step: stepNumber,
      kind: "info",
      text,
      object: objectId,
      ...(definition ? { definition } : {}),
    });
  }

  function startPartMovement(
    objectId: string,
    partName: string,
    build: (waitId: number, part: PartState) => ActivePartMovement,
  ): number {
    const waitId = nextWaitId++;
    if (objects.isInactive(objectId)) return waitId;

    const part = objects.lookupActive(objectId)?.parts[partName];
    if (!part) return waitId;

    // A new movement on the same Part replaces the old one, resolving the old waiter with false.
    const existingIndex = movements.findIndex(
      (m) => m.objectId === objectId && m.partName === partName,
    );
    if (existingIndex >= 0) {
      const replaced = movements[existingIndex]!;
      movements.splice(existingIndex, 1);
      queueResume(replaced, false);
    }

    movements.push(build(waitId, part));
    return waitId;
  }

  const host: ObjectCodeHost = {
    registerListener(objectId, objectEvent, selfOnly) {
      if (objects.isInactive(objectId)) return;
      listeners.push({ objectId, objectEvent, selfOnly });
    },

    sendObjectEvent(senderId, name, values) {
      if (objects.isInactive(senderId)) return;
      if (PREDEFINED_OBJECT_EVENTS.has(name)) {
        host.reportError(
          senderId,
          `Object Code cannot send predefined Object Event "${name}"`,
        );
        return;
      }
      if (!consumeObjectSendBudget(senderId)) return;
      queue.push({
        kind: "event",
        name,
        sender: senderId,
        values: clonePlainRecord(values),
      });
    },

    callObjectAction(call) {
      if (objects.isInactive(call.caller)) return;
      if (!consumeObjectSendBudget(call.caller)) return;
      queue.push({
        kind: "action",
        caller: call.caller,
        target: call.target,
        action: call.action,
        values: clonePlainRecord(call.values),
      });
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
      stepEvents.push({
        type: "sound",
        object: objectId,
        asset,
        position: { ...obj.position },
      });
    },

    playAnimation(objectId, clip) {
      if (objects.isInactive(objectId)) return;
      stepEvents.push({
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
      const waitId = nextWaitId++;
      if (!objects.isInactive(objectId)) {
        waits.push({
          waitId,
          objectId,
          routineId,
          remainingSteps: stepsForSeconds(seconds),
        });
      }
      return waitId;
    },

    startPartMove(
      objectId: string,
      routineId: number | null,
      partName: string,
      partialTarget: PartialPosition,
      seconds: number,
    ) {
      return startPartMovement(objectId, partName, (waitId, part) => {
        const start: Position = { ...part.position };
        return {
          kind: "move",
          waitId,
          objectId,
          routineId,
          partName,
          start,
          target: {
            x: partialTarget.x ?? start.x,
            y: partialTarget.y ?? start.y,
            z: partialTarget.z ?? start.z,
          },
          elapsedSteps: 0,
          totalSteps: stepsForSeconds(seconds),
        };
      });
    },

    startPartTurn(
      objectId: string,
      routineId: number | null,
      partName: string,
      angle: number,
      seconds: number,
    ) {
      return startPartMovement(objectId, partName, (waitId, part) => ({
        kind: "turn",
        waitId,
        objectId,
        routineId,
        partName,
        start: part.rotation,
        target: angle,
        elapsedSteps: 0,
        totalSteps: stepsForSeconds(seconds),
      }));
    },

    setObjectVisible(objectId, visible) {
      objects.updateObject(objectId, { visible });
    },

    removeObject(objectId) {
      if (!objects.removeObject(objectId)) return;
      cleanupObjectActivity(objectId);
    },

    beginRoutine(objectId) {
      const prevRoutineId = routines[objectId];
      if (prevRoutineId !== undefined) {
        const cancelled = removeMatchingWaitsAndMovements(
          (entry) =>
            entry.objectId === objectId && entry.routineId === prevRoutineId,
        );
        if (cancelled.length > 0) codeRunner?.cancelWaits(cancelled);
      }
      const routineId = nextRoutineId++;
      if (!objects.isInactive(objectId)) {
        routines[objectId] = routineId;
      }
      return routineId;
    },

    log(objectId, text, line) {
      const definition = objects.definitionOf(objectId);
      activeLog.push({
        step: stepNumber,
        kind: "code",
        text,
        object: objectId,
        ...(definition ? { definition } : {}),
        ...(line !== undefined ? { line } : {}),
      });
    },

    random() {
      return random.next();
    },

    reportError(objectId, text, options) {
      const definition = objects.definitionOf(objectId);
      activeLog.push({
        step: stepNumber,
        kind: "error",
        text,
        object: objectId,
        ...(definition ? { definition } : {}),
        ...(options?.line !== undefined ? { line: options.line } : {}),
      });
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
      queue: cloneQueue(queue),
      movements: cloneMovements(movements),
      waits: cloneWaits(waits),
      routines: { ...routines },
      disabledObjects: objects.snapshotDisabled(),
      removedObjects: objects.snapshotRemoved(),
      nextWaitId,
      nextRoutineId,
    };
  }

  function findReceivers(objectEvent: string, sender: string | null): string[] {
    const matched = new Set<string>();
    for (const reg of listeners) {
      if (reg.objectEvent !== objectEvent) continue;
      if (reg.selfOnly && reg.objectId !== sender) continue;
      if (!objects.isInactive(reg.objectId)) matched.add(reg.objectId);
    }
    return objects.objectOrder.filter((id) => matched.has(id));
  }

  function dispatchQueuedObjectEvent(item: QueuedObjectEvent): void {
    const receivers = findReceivers(item.name, item.sender);
    const senderDef =
      item.sender !== null ? objects.definitionOf(item.sender) : undefined;
    activeLog.push({
      step: stepNumber,
      kind: "event",
      text:
        receivers.length > 0
          ? `Object Event "${item.name}" -> ${receivers.join(", ")}`
          : `Object Event "${item.name}" -> nobody listened`,
      ...(item.sender !== null ? { object: item.sender } : {}),
      ...(senderDef ? { definition: senderDef } : {}),
    });
    for (const receiverId of receivers) {
      if (objects.isInactive(receiverId)) continue;
      codeRunner?.dispatchObjectEvent(
        receiverId,
        item.name,
        item.sender,
        item.values,
      );
    }
  }

  function queueActionPerformed(
    item: QueuedActionCall,
    values: Record<string, unknown>,
  ): void {
    queue.push({
      kind: "event",
      name: ACTION_PERFORMED,
      sender: item.target,
      values: {
        caller: item.caller,
        action: item.action,
        values: clonePlainRecord(values),
      },
    });
  }

  function refuseActionCall(
    item: QueuedActionCall,
    values: Record<string, unknown>,
    reason: string,
  ): void {
    const targetDef = objects.definitionOf(item.target);
    activeLog.push({
      step: stepNumber,
      kind: "refusal",
      text: `Object Action "${item.action}" on "${item.target}" refused: ${reason}`,
      object: item.target,
      ...(targetDef ? { definition: targetDef } : {}),
    });
    queue.push({
      kind: "event",
      name: ACTION_REFUSED,
      sender: item.target,
      values: {
        caller: item.caller,
        action: item.action,
        values: clonePlainRecord(values),
        reason,
      },
    });
  }

  function dispatchQueuedActionCall(item: QueuedActionCall): void {
    const targetDef = objects.definitionOf(item.target);
    activeLog.push({
      step: stepNumber,
      kind: "action",
      text: `Object Action "${item.action}" on "${item.target}" by "${item.caller}"`,
      object: item.target,
      ...(targetDef ? { definition: targetDef } : {}),
    });

    if (!objects.hasActive(item.target)) {
      refuseActionCall(
        item,
        clonePlainRecord(item.values),
        objects.isRemoved(item.target)
          ? `Object "${item.target}" has been removed`
          : `Object "${item.target}" does not exist`,
      );
      return;
    }

    const found = objects.findDeclaredAction(item.target, item.action);
    if (!found) {
      refuseActionCall(
        item,
        clonePlainRecord(item.values),
        `Object Action "${item.action}" is not declared`,
      );
      return;
    }

    const resolvedValues: Record<string, unknown> = {};
    for (const [key, decl] of Object.entries(found.declaration.values)) {
      resolvedValues[key] = Array.isArray(decl.default)
        ? [...decl.default]
        : decl.default;
    }
    for (const [key, value] of Object.entries(item.values)) {
      if (value !== undefined) resolvedValues[key] = clonePlainValue(value);
    }

    if (found.obj.available[item.action] !== true) {
      refuseActionCall(
        item,
        resolvedValues,
        `Object Action "${item.action}" is not available`,
      );
      return;
    }

    if (objects.isDisabled(item.target)) {
      refuseActionCall(item, resolvedValues, "Object Code is switched off");
      return;
    }

    if (!codeRunner) {
      queueActionPerformed(item, resolvedValues);
      return;
    }

    const result = codeRunner.dispatchActionCall({
      caller: item.caller,
      target: item.target,
      action: item.action,
      values: resolvedValues,
    });
    if (result.status === "performed") {
      queueActionPerformed(item, resolvedValues);
    } else {
      refuseActionCall(item, resolvedValues, result.reason);
    }
  }

  function dispatchQueuedResume(item: QueuedResume): void {
    if (objects.isInactive(item.objectId)) return;
    if (item.routineId !== null && routines[item.objectId] !== item.routineId) {
      return;
    }
    codeRunner?.resumeWait(item, item.value);
  }

  function processQueuePhase(): void {
    processingQueue = queue;
    processingCursor = 0;
    queue = [];

    for (
      processingCursor = 0;
      processingCursor < processingQueue.length;
      processingCursor++
    ) {
      const item = processingQueue[processingCursor]!;
      if (item.kind === "event") {
        dispatchQueuedObjectEvent(item);
      } else if (item.kind === "action") {
        dispatchQueuedActionCall(item);
      } else if (item.kind === "resume") {
        dispatchQueuedResume(item);
      }
    }
    processingQueue = [];
    processingCursor = 0;
  }

  function processMovementsAndWaitsPhase(): void {
    const nextMovements: ActivePartMovement[] = [];
    for (const move of movements) {
      if (objects.isInactive(move.objectId)) continue;
      const elapsedSteps = move.elapsedSteps + 1;
      const finished = elapsedSteps >= move.totalSteps;
      if (move.kind === "move") {
        const position = finished
          ? { ...move.target }
          : lerpPosition(
              move.start,
              move.target,
              elapsedSteps / move.totalSteps,
            );
        objects.updatePart(move.objectId, move.partName, { position });
      } else {
        const rotation = finished
          ? move.target
          : move.start +
            (move.target - move.start) * (elapsedSteps / move.totalSteps);
        objects.updatePart(move.objectId, move.partName, { rotation });
      }

      if (finished) {
        queueResume(move, true);
      } else {
        nextMovements.push({ ...move, elapsedSteps });
      }
    }
    movements = nextMovements;

    const nextWaits: ActiveWait[] = [];
    for (const entry of waits) {
      if (objects.isInactive(entry.objectId)) continue;
      const remainingSteps = entry.remainingSteps - 1;
      if (remainingSteps <= 0) {
        queueResume(entry, undefined);
      } else {
        nextWaits.push({ ...entry, remainingSteps });
      }
    }
    waits = nextWaits;
  }

  // Run each instance's definition code once before "mission started".
  codeRunner?.initialize(mission, host);
  queue.push({
    kind: "event",
    name: MISSION_STARTED,
    sender: null,
    values: {},
  });

  const initialLog: readonly LogEntry[] = activeLog.slice();
  activeLog = [];
  stepEvents = [];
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
      activeLog = [];
      stepEvents = [];
      sentCountByObject.clear();
      limitLoggedObjects.clear();

      // 1. Inputs: player movement (used in phase 4) and external action calls.
      if (input.actionCalls) {
        for (const call of input.actionCalls) {
          queue.push({
            kind: "action",
            caller: call.caller,
            target: call.target,
            action: call.action,
            values: call.values ? clonePlainRecord(call.values) : {},
          });
        }
      }

      // 2. Queue from the previous step.
      processQueuePhase();

      // 3. Movements of Parts and waiting times.
      processMovementsAndWaitsPhase();

      // 4. The android.
      const androidStep = android.step(input);
      objects.setAndroidPose(androidStep.state.position, androidStep.rotation);
      if (androidStep.events.length > 0) stepEvents.push(...androidStep.events);

      const events = stepEvents;
      const stepLog = activeLog;
      activeLog = [];
      stepEvents = [];
      state = snapshotState();
      return { events, log: stepLog };
    },
    dispose() {
      codeRunner?.dispose();
    },
  };
}
