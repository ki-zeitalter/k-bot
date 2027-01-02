import {
  ANDROID_DEFINITION_ID,
  definitionFor,
  type Bounds,
  type Direction,
  type LogEntry,
  type Mission,
  type ObjectInstance,
  type PartLight,
  type Position,
  type PropertyValue,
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
import { createRandom } from "./random.ts";
import { STEPS_PER_SECOND } from "./step-clock.ts";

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
/** Maximum Object Events and Object Action calls one Object Instance may enqueue in a single Simulation Step (ADR 0012). */
const MAX_QUEUE_ITEMS_PER_OBJECT_PER_STEP = 100;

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
  readonly sound: string | null;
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

export interface LandingEvent {
  readonly type: "landing";
  readonly position: Position;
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
    sound: null,
    parts,
    properties: { ...instance.properties },
    available: { ...instance.available },
  };
}

function initialBaseState(mission: Mission): {
  objects: ObjectState[];
  android: AndroidState;
  androidIndex: number;
  objectIndexById: Map<string, number>;
  definitionById: Map<string, string>;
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

  const objectIndexById = new Map<string, number>();
  const definitionById = new Map<string, string>();
  const objects = mission.objects.map((instance, index) => {
    objectIndexById.set(instance.id, index);
    definitionById.set(instance.id, instance.definition);
    return buildObjectState(
      mission,
      instance,
      index === androidIndex ? androidPosition : undefined,
    );
  });

  return {
    androidIndex,
    objectIndexById,
    definitionById,
    objects,
    android: {
      id: androidInstance.id,
      position: androidPosition,
      facing,
      movement: "standing",
      distance: 0,
    },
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
  const base = initialBaseState(mission);
  const { objectIndexById, definitionById } = base;
  let androidIndex = base.androidIndex;
  const objectOrder = mission.objects.map((instance) => instance.id);

  let currentObjects: ObjectState[] = base.objects;
  let currentAndroid: AndroidState = base.android;
  let outcome: MissionOutcome = { status: "running" };
  let stepNumber = 0;
  let jumpStep = 0;

  let queue: QueueItem[] = [];
  let processingQueue: QueueItem[] = [];
  let processingCursor = 0;
  let movements: ActivePartMovement[] = [];
  let waits: ActiveWait[] = [];
  const routines: Record<string, number> = {};
  const disabledObjects = new Set<string>();
  const removedObjects = new Map<string, ObjectState>();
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

  function isInactiveObject(objectId: string): boolean {
    return disabledObjects.has(objectId) || removedObjects.has(objectId);
  }

  function lookupObject(objectId: string): ObjectState | undefined {
    const index = objectIndexById.get(objectId);
    if (index !== undefined) return currentObjects[index];
    return removedObjects.get(objectId);
  }

  function rebuildObjectIndices(): void {
    objectIndexById.clear();
    for (let i = 0; i < currentObjects.length; i++) {
      const obj = currentObjects[i]!;
      objectIndexById.set(obj.id, i);
      if (obj.id === currentAndroid.id) androidIndex = i;
    }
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
    if (disabledObjects.has(objectId)) return;
    disabledObjects.add(objectId);
    cleanupObjectActivity(objectId);
    codeRunner?.disableObject(objectId);
  }

  function consumeObjectSendBudget(objectId: string): boolean {
    const count = sentCountByObject.get(objectId) ?? 0;
    if (count >= MAX_QUEUE_ITEMS_PER_OBJECT_PER_STEP) {
      if (!limitLoggedObjects.has(objectId)) {
        limitLoggedObjects.add(objectId);
        const def = definitionById.get(objectId);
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

  function findDeclaredAction(objectId: string, action: string) {
    const index = objectIndexById.get(objectId);
    if (index === undefined) return undefined;
    const obj = currentObjects[index]!;
    const definition = definitionFor(mission, obj.definition);
    if (!definition || !Object.hasOwn(definition.actions, action)) {
      return undefined;
    }
    return { index, obj, declaration: definition.actions[action]! };
  }

  function updateObject(
    objectId: string,
    patch: Partial<Pick<ObjectState, "visible" | "sound">>,
  ): void {
    if (isInactiveObject(objectId)) return;
    const index = objectIndexById.get(objectId);
    if (index === undefined) return;
    const obj = currentObjects[index]!;
    if (
      (patch.visible === undefined || obj.visible === patch.visible) &&
      (patch.sound === undefined || obj.sound === patch.sound)
    ) {
      return;
    }
    currentObjects = currentObjects.slice();
    currentObjects[index] = {
      ...obj,
      ...patch,
    };
  }

  function updatePart(
    objectId: string,
    partName: string,
    patch: Partial<Pick<PartState, "position" | "rotation" | "light">>,
  ): void {
    const index = objectIndexById.get(objectId);
    if (index === undefined) return;
    const obj = currentObjects[index];
    if (!obj) return;
    const part = obj.parts[partName];
    if (!part) return;

    currentObjects = currentObjects.slice();
    currentObjects[index] = {
      ...obj,
      parts: {
        ...obj.parts,
        [partName]: {
          ...part,
          ...patch,
        },
      },
    };
  }

  function finishMission(
    objectId: string,
    nextOutcome: Exclude<MissionOutcome, { status: "running" }>,
    text: string,
  ): void {
    if (isInactiveObject(objectId) || outcome.status !== "running") return;
    outcome = nextOutcome;
    const definition = definitionById.get(objectId);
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
    if (isInactiveObject(objectId)) return waitId;

    const index = objectIndexById.get(objectId);
    const obj = index !== undefined ? currentObjects[index] : undefined;
    const part = obj?.parts[partName];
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
      if (isInactiveObject(objectId)) return;
      listeners.push({ objectId, objectEvent, selfOnly });
    },

    sendObjectEvent(senderId, name, values) {
      if (isInactiveObject(senderId)) return;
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
      if (isInactiveObject(call.caller)) return;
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
      if (isInactiveObject(objectId)) return true;
      const found = findDeclaredAction(objectId, action);
      if (!found) return false;
      if (found.obj.available[action] === available) return true;
      currentObjects = currentObjects.slice();
      currentObjects[found.index] = {
        ...found.obj,
        available: {
          ...found.obj.available,
          [action]: available,
        },
      };
      return true;
    },

    isActionAvailable(objectId, action) {
      const found = findDeclaredAction(objectId, action);
      return found !== undefined && found.obj.available[action] === true;
    },

    getObjectPosition(objectId) {
      return lookupObject(objectId)?.position;
    },

    getObjectRotation(objectId) {
      return lookupObject(objectId)?.rotation;
    },

    getObjectVisible(objectId) {
      return lookupObject(objectId)?.visible;
    },

    getObjectSound(objectId) {
      return lookupObject(objectId)?.sound;
    },

    setObjectSound(objectId, sound) {
      updateObject(objectId, { sound });
    },

    playSound(objectId, asset) {
      if (isInactiveObject(objectId)) return;
      const obj = lookupObject(objectId);
      if (!obj) return;
      stepEvents.push({
        type: "sound",
        object: objectId,
        asset,
        position: { ...obj.position },
      });
    },

    playAnimation(objectId, clip) {
      if (isInactiveObject(objectId)) return;
      stepEvents.push({
        type: "animation",
        object: objectId,
        clip,
        step: stepNumber,
      });
    },

    getPartPosition(objectId, partName) {
      return lookupObject(objectId)?.parts[partName]?.position;
    },

    getPartRotation(objectId, partName) {
      return lookupObject(objectId)?.parts[partName]?.rotation;
    },

    getPartLight(objectId, partName) {
      return lookupObject(objectId)?.parts[partName]?.light;
    },

    setPartLight(objectId, partName, light) {
      if (isInactiveObject(objectId)) return;
      updatePart(objectId, partName, {
        light: light ? { ...light } : null,
      });
    },

    findObjectsByTag(tag) {
      const matched: string[] = [];
      for (const obj of currentObjects) {
        if (obj.tags.includes(tag)) matched.push(obj.id);
      }
      return matched;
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
      if (!isInactiveObject(objectId)) {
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
      updateObject(objectId, { visible });
    },

    removeObject(objectId) {
      if (isInactiveObject(objectId) || objectId === currentAndroid.id) return;
      const index = objectIndexById.get(objectId);
      if (index === undefined) return;
      removedObjects.set(objectId, currentObjects[index]!);
      cleanupObjectActivity(objectId);
      currentObjects = currentObjects.filter((obj) => obj.id !== objectId);
      rebuildObjectIndices();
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
      if (!isInactiveObject(objectId)) {
        routines[objectId] = routineId;
      }
      return routineId;
    },

    log(objectId, text, line) {
      const definition = definitionById.get(objectId);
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
      const definition = definitionById.get(objectId);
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
      android: currentAndroid,
      objects: currentObjects,
      randomState: random.state,
      queue: cloneQueue(queue),
      movements: cloneMovements(movements),
      waits: cloneWaits(waits),
      routines: { ...routines },
      disabledObjects: [...disabledObjects],
      removedObjects: [...removedObjects.values()],
      nextWaitId,
      nextRoutineId,
    };
  }

  function findReceivers(objectEvent: string, sender: string | null): string[] {
    const matched = new Set<string>();
    for (const reg of listeners) {
      if (reg.objectEvent !== objectEvent) continue;
      if (reg.selfOnly && reg.objectId !== sender) continue;
      if (!isInactiveObject(reg.objectId)) matched.add(reg.objectId);
    }
    return objectOrder.filter((id) => matched.has(id));
  }

  function dispatchQueuedObjectEvent(item: QueuedObjectEvent): void {
    const receivers = findReceivers(item.name, item.sender);
    const senderDef =
      item.sender !== null ? definitionById.get(item.sender) : undefined;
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
      if (isInactiveObject(receiverId)) continue;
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
    const targetDef = definitionById.get(item.target);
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
    const targetDef = definitionById.get(item.target);
    activeLog.push({
      step: stepNumber,
      kind: "action",
      text: `Object Action "${item.action}" on "${item.target}" by "${item.caller}"`,
      object: item.target,
      ...(targetDef ? { definition: targetDef } : {}),
    });

    if (!objectIndexById.has(item.target)) {
      refuseActionCall(
        item,
        clonePlainRecord(item.values),
        removedObjects.has(item.target)
          ? `Object "${item.target}" has been removed`
          : `Object "${item.target}" does not exist`,
      );
      return;
    }

    const found = findDeclaredAction(item.target, item.action);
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

    if (disabledObjects.has(item.target)) {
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
    if (isInactiveObject(item.objectId)) return;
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
      if (isInactiveObject(move.objectId)) continue;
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
        updatePart(move.objectId, move.partName, { position });
      } else {
        const rotation = finished
          ? move.target
          : move.start +
            (move.target - move.start) * (elapsedSteps / move.totalSteps);
        updatePart(move.objectId, move.partName, { rotation });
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
      if (isInactiveObject(entry.objectId)) continue;
      const remainingSteps = entry.remainingSteps - 1;
      if (remainingSteps <= 0) {
        queueResume(entry, undefined);
      } else {
        nextWaits.push({ ...entry, remainingSteps });
      }
    }
    waits = nextWaits;
  }

  function stepAndroidPhase(input: SimulationInput): SimulationEvent[] {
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
      mission.bounds.minX,
      mission.bounds.maxX,
    );
    const z = clamp(
      prevAndroid.position.z + input.z * stepDistance,
      mission.bounds.minZ,
      mission.bounds.maxZ,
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

    const objects = currentObjects.slice();
    const prevAndroidObject = objects[androidIndex]!;
    objects[androidIndex] = {
      ...prevAndroidObject,
      position,
      rotation: degreesFromFacing(facing),
    };
    currentObjects = objects;

    return landed ? [{ type: "landing", position }] : [];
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
      const androidEvents = stepAndroidPhase(input);
      if (androidEvents.length > 0) stepEvents.push(...androidEvents);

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
