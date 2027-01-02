import type { LogEntry, LogKind } from "./mission.ts";
import {
  ACTION_PERFORMED,
  ACTION_REFUSED,
  PREDEFINED_OBJECT_EVENTS,
  type ObjectActionCall,
  type ObjectCodeRunner,
  type QueueItem,
  type QueuedActionCall,
  type QueuedObjectEvent,
  type QueuedResume,
  type Waiter,
} from "./object-code.ts";
import type { ObjectStore } from "./object-store.ts";

/** Maximum Object Events and Object Action calls one Object Instance may enqueue in a single Simulation Step (ADR 0012). */
const MAX_QUEUE_ITEMS_PER_OBJECT_PER_STEP = 100;

export interface ActionCallInput {
  readonly caller: string;
  readonly target: string;
  readonly action: string;
  readonly values?: Readonly<Record<string, unknown>>;
}

export interface LogMeta {
  readonly object?: string;
  readonly line?: number;
}

export interface LogCollector {
  record(step: number, kind: LogKind, text: string, meta?: LogMeta): void;
  drain(): readonly LogEntry[];
}

export function createLogCollector(
  definitionOf: (objectId: string) => string | undefined,
): LogCollector {
  let entries: LogEntry[] = [];
  return {
    record(step, kind, text, meta) {
      const object = meta?.object;
      const definition =
        object !== undefined ? definitionOf(object) : undefined;
      entries.push({
        step,
        kind,
        text,
        ...(object !== undefined ? { object } : {}),
        ...(definition ? { definition } : {}),
        ...(meta?.line !== undefined ? { line: meta.line } : {}),
      });
    },
    drain() {
      const drained = entries;
      entries = [];
      return drained;
    },
  };
}

export interface Scheduler {
  readonly nextRoutineId: number;
  registerListener(
    objectId: string,
    objectEvent: string,
    selfOnly: boolean,
  ): void;
  enqueueSystemEvent(
    name: string,
    sender: string | null,
    values: Readonly<Record<string, unknown>>,
  ): void;
  enqueueObjectEvent(
    senderId: string,
    name: string,
    values: Readonly<Record<string, unknown>>,
    stepNumber: number,
    log: LogCollector,
  ): void;
  enqueueActionCall(
    call: ObjectActionCall,
    stepNumber: number,
    log: LogCollector,
  ): void;
  enqueueExternalActionCalls(calls: readonly ActionCallInput[]): void;
  /** Lets waiting code go on in the next Simulation Step. */
  queueResume(waiter: Waiter, value: unknown): void;
  beginRoutine(objectId: string): {
    readonly routineId: number;
    readonly previousRoutineId: number | undefined;
  };
  cancelMatchingResumes(predicate: (entry: Waiter) => boolean): number[];
  clearObject(objectId: string): number[];
  resetStepLimits(): void;
  processQueue(stepNumber: number, log: LogCollector): void;
  snapshotQueue(): readonly QueueItem[];
  snapshotRoutines(): Readonly<Record<string, number>>;
}

interface ListenerRegistration {
  readonly objectId: string;
  readonly objectEvent: string;
  readonly selfOnly: boolean;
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

export function createScheduler(
  objects: ObjectStore,
  codeRunner?: ObjectCodeRunner,
): Scheduler {
  let queue: QueueItem[] = [];
  let processingQueue: QueueItem[] = [];
  let processingCursor = 0;
  const routines: Record<string, number> = {};
  const listeners: ListenerRegistration[] = [];
  const sentCountByObject = new Map<string, number>();
  const limitLoggedObjects = new Set<string>();
  let nextRoutineId = 1;

  function consumeObjectSendBudget(
    objectId: string,
    stepNumber: number,
    log: LogCollector,
  ): boolean {
    const count = sentCountByObject.get(objectId) ?? 0;
    if (count >= MAX_QUEUE_ITEMS_PER_OBJECT_PER_STEP) {
      if (!limitLoggedObjects.has(objectId)) {
        limitLoggedObjects.add(objectId);
        log.record(
          stepNumber,
          "warning",
          `Object "${objectId}" exceeded the limit of ${MAX_QUEUE_ITEMS_PER_OBJECT_PER_STEP} Object Events and Object Action calls in one Simulation Step; dropping the rest`,
          { object: objectId },
        );
      }
      return false;
    }
    sentCountByObject.set(objectId, count + 1);
    return true;
  }

  function cancelMatchingResumes(
    predicate: (entry: Waiter) => boolean,
  ): number[] {
    const keptQueue: QueueItem[] = [];
    const queuedWaitIds: number[] = [];
    for (const item of queue) {
      if (item.kind === "resume" && predicate(item)) {
        queuedWaitIds.push(item.waitId);
      } else {
        keptQueue.push(item);
      }
    }
    queue = keptQueue;

    const inFlightWaitIds: number[] = [];
    for (let i = processingCursor; i < processingQueue.length; i++) {
      const item = processingQueue[i]!;
      if (item.kind === "resume" && predicate(item)) {
        inFlightWaitIds.push(item.waitId);
      }
    }

    return [...queuedWaitIds, ...inFlightWaitIds];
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

  function dispatchQueuedObjectEvent(
    item: QueuedObjectEvent,
    stepNumber: number,
    log: LogCollector,
  ): void {
    const receivers = findReceivers(item.name, item.sender);
    log.record(
      stepNumber,
      "event",
      receivers.length > 0
        ? `Object Event "${item.name}" -> ${receivers.join(", ")}`
        : `Object Event "${item.name}" -> nobody listened`,
      item.sender !== null ? { object: item.sender } : undefined,
    );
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
    stepNumber: number,
    log: LogCollector,
  ): void {
    log.record(
      stepNumber,
      "refusal",
      `Object Action "${item.action}" on "${item.target}" refused: ${reason}`,
      { object: item.target },
    );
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

  function dispatchQueuedActionCall(
    item: QueuedActionCall,
    stepNumber: number,
    log: LogCollector,
  ): void {
    log.record(
      stepNumber,
      "action",
      `Object Action "${item.action}" on "${item.target}" by "${item.caller}"`,
      { object: item.target },
    );

    if (!objects.hasActive(item.target)) {
      refuseActionCall(
        item,
        clonePlainRecord(item.values),
        objects.isRemoved(item.target)
          ? `Object "${item.target}" has been removed`
          : `Object "${item.target}" does not exist`,
        stepNumber,
        log,
      );
      return;
    }

    const found = objects.findDeclaredAction(item.target, item.action);
    if (!found) {
      refuseActionCall(
        item,
        clonePlainRecord(item.values),
        `Object Action "${item.action}" is not declared`,
        stepNumber,
        log,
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
        stepNumber,
        log,
      );
      return;
    }

    if (objects.isDisabled(item.target)) {
      refuseActionCall(
        item,
        resolvedValues,
        "Object Code is switched off",
        stepNumber,
        log,
      );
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
      refuseActionCall(item, resolvedValues, result.reason, stepNumber, log);
    }
  }

  function dispatchQueuedResume(item: QueuedResume): void {
    if (objects.isInactive(item.objectId)) return;
    if (item.routineId !== null && routines[item.objectId] !== item.routineId) {
      return;
    }
    codeRunner?.resumeWait(item, item.value);
  }

  return {
    get nextRoutineId() {
      return nextRoutineId;
    },

    registerListener(objectId, objectEvent, selfOnly) {
      if (objects.isInactive(objectId)) return;
      listeners.push({ objectId, objectEvent, selfOnly });
    },

    enqueueSystemEvent(name, sender, values) {
      queue.push({
        kind: "event",
        name,
        sender,
        values: clonePlainRecord(values),
      });
    },

    enqueueObjectEvent(senderId, name, values, stepNumber, log) {
      if (objects.isInactive(senderId)) return;
      if (PREDEFINED_OBJECT_EVENTS.has(name)) {
        log.record(
          stepNumber,
          "error",
          `Object Code cannot send predefined Object Event "${name}"`,
          { object: senderId },
        );
        return;
      }
      if (!consumeObjectSendBudget(senderId, stepNumber, log)) return;
      queue.push({
        kind: "event",
        name,
        sender: senderId,
        values: clonePlainRecord(values),
      });
    },

    enqueueActionCall(call, stepNumber, log) {
      if (objects.isInactive(call.caller)) return;
      if (!consumeObjectSendBudget(call.caller, stepNumber, log)) return;
      queue.push({
        kind: "action",
        caller: call.caller,
        target: call.target,
        action: call.action,
        values: clonePlainRecord(call.values),
      });
    },

    enqueueExternalActionCalls(calls) {
      for (const call of calls) {
        queue.push({
          kind: "action",
          caller: call.caller,
          target: call.target,
          action: call.action,
          values: call.values ? clonePlainRecord(call.values) : {},
        });
      }
    },

    queueResume({ waitId, objectId, routineId }, value) {
      queue.push({ kind: "resume", waitId, objectId, routineId, value });
    },

    beginRoutine(objectId) {
      const previousRoutineId = routines[objectId];
      const routineId = nextRoutineId++;
      if (!objects.isInactive(objectId)) {
        routines[objectId] = routineId;
      }
      return { routineId, previousRoutineId };
    },

    cancelMatchingResumes,

    clearObject(objectId) {
      delete routines[objectId];
      for (let i = listeners.length - 1; i >= 0; i--) {
        if (listeners[i]!.objectId === objectId) listeners.splice(i, 1);
      }
      return cancelMatchingResumes((entry) => entry.objectId === objectId);
    },

    resetStepLimits() {
      sentCountByObject.clear();
      limitLoggedObjects.clear();
    },

    processQueue(stepNumber, log) {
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
          dispatchQueuedObjectEvent(item, stepNumber, log);
        } else if (item.kind === "action") {
          dispatchQueuedActionCall(item, stepNumber, log);
        } else if (item.kind === "resume") {
          dispatchQueuedResume(item);
        }
      }
      processingQueue = [];
      processingCursor = 0;
    },

    snapshotQueue() {
      return cloneQueue(queue);
    },

    snapshotRoutines() {
      return { ...routines };
    },
  };
}
