// oxlint-disable-next-line import/no-unassigned-import -- has to run before quickjs-wasi loads
import "./dispose-polyfill.ts";
import {
  DEFAULT_STACK_SIZE,
  EvalFlags,
  Intrinsics,
  JSException,
  QuickJS,
  type JSValueHandle,
  type QuickJSOptions,
} from "quickjs-wasi";
import {
  ACTION_PERFORMED,
  ACTION_REFUSED,
  definitionFor,
  MISSION_STARTED,
  PREDEFINED_OBJECT_EVENTS,
  type ActionCallOutcome,
  type Mission,
  type ObjectCodeHost,
  type ObjectCodeRunner,
  type PartialPosition,
  type PartLight,
  type Waiter,
} from "../simulation/index.ts";
import { GUEST_RUNTIME } from "./guest-runtime.ts";
import { VM_HARDENING } from "./vm-hardening.ts";

/** Starting memory limit for the whole Mission interpreter (ADR 0013 / Spec: Game core). */
const MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;

/** Starting interrupt limit per execution turn (ADR 0013 / Spec: Game core). */
const INTERRUPT_LIMIT = 200;

/**
 * Built-in functions that go through a list or text charge one call of the interrupt handler for this
 * many elements, so a loop around a large `sort` or spread stops immediately (ADR 0013).
 */
const WORK_ELEMENTS_PER_INTERRUPT = 1000;

/** Enabled QuickJS intrinsics: omits Date, performance, WeakRef, DOMException and atob/btoa. */
const SANDBOX_INTRINSICS =
  Intrinsics.ALL &
  ~Intrinsics.DATE &
  ~Intrinsics.PERFORMANCE &
  ~Intrinsics.DOM_EXCEPTION &
  ~Intrinsics.ATOB_BTOA &
  ~Intrinsics.WEAK_REF;

/** Lines added before definition.code line 1 by our per-instance wrapper function. */
const WRAPPER_HEADER_LINES = 1;

interface Rejection {
  readonly promise: JSValueHandle;
  readonly reason: JSValueHandle;
}

export type WasmBinary = QuickJSOptions["wasm"];

export type WasmSource = WasmBinary | (() => Promise<WasmBinary>);

function filenameForDefinition(definitionId: string): string {
  return `definition:${definitionId}.js`;
}

function extractLineFromStack(
  stack: string,
  filename: string | undefined,
): number | undefined {
  if (!stack || !filename) return undefined;
  const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`${escaped}:(\\d+)(?::\\d+)?`).exec(stack);
  if (!match?.[1]) return undefined;
  const rawLine = Number.parseInt(match[1], 10);
  if (!Number.isFinite(rawLine)) return undefined;
  return Math.max(1, rawLine - WRAPPER_HEADER_LINES);
}

async function resolveWasm(source: WasmSource): Promise<WasmBinary> {
  return typeof source === "function" ? await source() : source;
}

function readPartialPosition(handle: JSValueHandle): PartialPosition {
  const result: { x?: number; y?: number; z?: number } = {};
  for (const axis of ["x", "y", "z"] as const) {
    const prop = handle.getProp(axis);
    try {
      if (prop.isNumber) result[axis] = prop.toNumber();
    } finally {
      prop.dispose();
    }
  }
  return result;
}

function readOptionalNumber(handle: JSValueHandle): number | null {
  return handle.isNull || handle.isUndefined ? null : handle.toNumber();
}

function readPartLight(handle: JSValueHandle): PartLight | null {
  if (handle.isNull || handle.isUndefined) return null;
  const color = handle.getProp("color").consume((h) => h.toString());
  const strength = handle.getProp("strength").consume((h) => h.toNumber());
  const range = handle.getProp("range").consume((h) => h.toNumber());
  const flashing = handle.getProp("flashing").consume((h) => h.toBoolean());
  return { color, strength, range, flashing };
}

function withHandles(
  fn: (own: <T extends JSValueHandle>(handle: T) => T) => void,
): void {
  const owned: JSValueHandle[] = [];
  const own = <T extends JSValueHandle>(handle: T): T => {
    owned.push(handle);
    return handle;
  };
  try {
    fn(own);
  } finally {
    for (let i = owned.length - 1; i >= 0; i--) {
      owned[i]!.dispose();
    }
  }
}

function parseValuesJson(handle: JSValueHandle): Record<string, unknown> {
  const parsed: unknown = JSON.parse(handle.toString());
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  return Object.fromEntries(Object.entries(parsed));
}

function createHostBridgeObject(
  vm: QuickJS,
  getHost: () => ObjectCodeHost,
  getDefinitionFilename: (objectId: string) => string | undefined,
  chargeWork: (amount: number) => boolean,
): JSValueHandle {
  const hostObj = vm.newObject();

  const registerFn = (
    name: string,
    fn: (...args: JSValueHandle[]) => JSValueHandle,
  ) => {
    const handle = vm.newFunction(`__kbot_${name}`, fn);
    vm.setProp(hostObj, name, handle);
    handle.dispose();
  };

  registerFn("registerListener", (objectId, objectEvent, selfOnly) => {
    getHost().registerListener(
      objectId.toString(),
      objectEvent.toString(),
      selfOnly.toBoolean(),
    );
    return vm.undefined;
  });

  registerFn("sendObjectEvent", (senderId, name, valuesJson) => {
    getHost().sendObjectEvent(
      senderId.toString(),
      name.toString(),
      parseValuesJson(valuesJson),
    );
    return vm.undefined;
  });

  registerFn("callObjectAction", (callerId, targetId, action, valuesJson) => {
    getHost().callObjectAction({
      caller: callerId.toString(),
      target: targetId.toString(),
      action: action.toString(),
      values: parseValuesJson(valuesJson),
    });
    return vm.undefined;
  });

  registerFn("setActionAvailable", (objectId, action, available) => {
    return getHost().setActionAvailable(
      objectId.toString(),
      action.toString(),
      available.toBoolean(),
    )
      ? vm.true
      : vm.false;
  });

  registerFn("isActionAvailable", (objectId, action) => {
    return getHost().isActionAvailable(objectId.toString(), action.toString())
      ? vm.true
      : vm.false;
  });

  registerFn("getObjectPosition", (objectId) => {
    const pos = getHost().getObjectPosition(objectId.toString());
    return pos ? vm.hostToHandle(pos) : vm.undefined;
  });

  registerFn("getObjectRotation", (objectId) => {
    const rot = getHost().getObjectRotation(objectId.toString());
    return rot !== undefined ? vm.newNumber(rot) : vm.undefined;
  });

  registerFn("getObjectVisible", (objectId) => {
    const visible = getHost().getObjectVisible(objectId.toString());
    if (visible === undefined) return vm.undefined;
    return visible ? vm.true : vm.false;
  });

  registerFn("getObjectSound", (objectId) => {
    const sound = getHost().getObjectSound(objectId.toString());
    if (sound === undefined) return vm.undefined;
    return sound === null ? vm.null : vm.newString(sound);
  });

  registerFn("setObjectSound", (objectId, soundHandle) => {
    const sound =
      soundHandle.isNull || soundHandle.isUndefined
        ? null
        : soundHandle.toString();
    getHost().setObjectSound(objectId.toString(), sound);
    return vm.undefined;
  });

  registerFn("playSound", (objectId, asset) => {
    getHost().playSound(objectId.toString(), asset.toString());
    return vm.undefined;
  });

  registerFn("playAnimation", (objectId, clip) => {
    getHost().playAnimation(objectId.toString(), clip.toString());
    return vm.undefined;
  });

  registerFn("getPartPosition", (objectId, partName) => {
    const pos = getHost().getPartPosition(
      objectId.toString(),
      partName.toString(),
    );
    return pos ? vm.hostToHandle(pos) : vm.undefined;
  });

  registerFn("getPartRotation", (objectId, partName) => {
    const rot = getHost().getPartRotation(
      objectId.toString(),
      partName.toString(),
    );
    return rot !== undefined ? vm.newNumber(rot) : vm.undefined;
  });

  registerFn("getPartLight", (objectId, partName) => {
    const light = getHost().getPartLight(
      objectId.toString(),
      partName.toString(),
    );
    if (light === undefined) return vm.undefined;
    return light === null ? vm.null : vm.hostToHandle(light);
  });

  registerFn("setPartLight", (objectId, partName, lightHandle) => {
    getHost().setPartLight(
      objectId.toString(),
      partName.toString(),
      readPartLight(lightHandle),
    );
    return vm.undefined;
  });

  registerFn("findObjectsByTag", (tag) => {
    return vm.hostToHandle(getHost().findObjectsByTag(tag.toString()));
  });

  registerFn("getMissionTime", () => {
    return vm.newNumber(getHost().getMissionTime());
  });

  registerFn("solveMission", (objectId) => {
    getHost().solveMission(objectId.toString());
    return vm.undefined;
  });

  registerFn("failMission", (objectId, reason) => {
    getHost().failMission(objectId.toString(), reason.toString());
    return vm.undefined;
  });

  registerFn("startWait", (objectId, routineId, seconds) => {
    const waitId = getHost().startWait(
      objectId.toString(),
      readOptionalNumber(routineId),
      seconds.toNumber(),
    );
    return vm.newNumber(waitId);
  });

  registerFn("startPartMove", (objectId, routineId, partName, target, secs) => {
    const waitId = getHost().startPartMove(
      objectId.toString(),
      readOptionalNumber(routineId),
      partName.toString(),
      readPartialPosition(target),
      secs.toNumber(),
    );
    return vm.newNumber(waitId);
  });

  registerFn("startPartTurn", (objectId, routineId, partName, angle, secs) => {
    const waitId = getHost().startPartTurn(
      objectId.toString(),
      readOptionalNumber(routineId),
      partName.toString(),
      angle.toNumber(),
      secs.toNumber(),
    );
    return vm.newNumber(waitId);
  });

  registerFn("setObjectVisible", (objectId, visible) => {
    getHost().setObjectVisible(objectId.toString(), visible.toBoolean());
    return vm.undefined;
  });

  registerFn("removeObject", (objectId) => {
    getHost().removeObject(objectId.toString());
    return vm.undefined;
  });

  registerFn("beginRoutine", (objectId) => {
    const routineId = getHost().beginRoutine(objectId.toString());
    return vm.newNumber(routineId);
  });

  registerFn("log", (objectId, text, stack) => {
    const id = objectId.toString();
    const line = extractLineFromStack(
      stack.toString(),
      getDefinitionFilename(id),
    );
    getHost().log(id, text.toString(), line);
    return vm.undefined;
  });

  registerFn("random", () => vm.newNumber(getHost().random()));

  registerFn("reportError", (objectId, text, stack) => {
    const id = objectId.toString();
    const line = extractLineFromStack(
      stack.toString(),
      getDefinitionFilename(id),
    );
    getHost().reportError(id, text.toString(), line ? { line } : undefined);
    return vm.undefined;
  });

  registerFn("chargeWork", (amount) => {
    return chargeWork(amount.toNumber()) ? vm.true : vm.false;
  });

  return hostObj;
}

/**
 * Creates a fresh Object Code runner backed by a single `quickjs-wasi` interpreter for one Mission.
 * This directory is the only place in the codebase that knows `quickjs-wasi`.
 */
export async function createObjectCodeRunner(
  wasmSource: WasmSource,
): Promise<ObjectCodeRunner> {
  const wasm = await resolveWasm(wasmSource);

  let interruptBudgetEnabled = false;
  let interruptCount = 0;
  let workRemainder = 0;

  let host: ObjectCodeHost | null = null;
  const objectDefinitions = new Map<string, string>();
  const compiledDefinitions = new Map<string, JSValueHandle>();
  /** Promises that failed in this turn and that no code has handled yet. */
  const rejections = new Map<number, Rejection>();
  let discardingJobs = false;
  let disposed = false;

  const vm = await QuickJS.create({
    wasm,
    intrinsics: SANDBOX_INTRINSICS,
    memoryLimit: MEMORY_LIMIT_BYTES,
    interruptHandler: () => {
      if (!interruptBudgetEnabled) return false;
      interruptCount += 1;
      return interruptCount > INTERRUPT_LIMIT;
    },
    onUnhandledRejection: (
      promise: JSValueHandle,
      reason: JSValueHandle,
      isHandled: boolean,
    ) => {
      if (discardingJobs) return;
      if (!isHandled) {
        rejections.set(promise.identity, {
          promise: promise.dup(),
          reason: reason.dup(),
        });
      } else {
        dropRejection(promise.identity);
      }
    },
    wasi: (memory: { readonly buffer: ArrayBuffer }) => ({
      clock_time_get(_clockId: number, _precision: bigint, resultPtr: number) {
        new DataView(memory.buffer).setBigUint64(resultPtr, 0n, true);
        return 0;
      },
      random_get(ptr: number, len: number) {
        new Uint8Array(memory.buffer, ptr, len).fill(0x42);
        return 0;
      },
    }),
  });

  function dropRejection(identity: number): void {
    const rejection = rejections.get(identity);
    rejections.delete(identity);
    rejection?.promise.dispose();
    rejection?.reason.dispose();
  }

  const requireHost = (): ObjectCodeHost => {
    if (!host) throw new Error("Object Code runner is not initialized");
    return host;
  };

  const getFilename = (objectId: string): string | undefined => {
    const defId = objectDefinitions.get(objectId);
    return defId ? filenameForDefinition(defId) : undefined;
  };

  const chargeWork = (amount: number): boolean => {
    if (!interruptBudgetEnabled || !Number.isFinite(amount) || amount <= 0) {
      return false;
    }
    workRemainder += amount;
    const rounds = Math.floor(workRemainder / WORK_ELEMENTS_PER_INTERRUPT);
    if (rounds > 0) {
      workRemainder -= rounds * WORK_ELEMENTS_PER_INTERRUPT;
      interruptCount += rounds;
    }
    return interruptCount > INTERRUPT_LIMIT;
  };

  let bridge: JSValueHandle;
  {
    const hardenFn = vm.evalCode(VM_HARDENING, "<vm-hardening>");
    const hostObj = createHostBridgeObject(
      vm,
      requireHost,
      getFilename,
      chargeWork,
    );
    let sandbox: JSValueHandle | undefined;
    let runtimeFn: JSValueHandle | undefined;
    let eventConstants: JSValueHandle | undefined;
    let reservedEvents: JSValueHandle | undefined;
    try {
      sandbox = vm.callFunction(hardenFn, vm.undefined, hostObj);
      runtimeFn = vm.evalCode(GUEST_RUNTIME, "<guest-runtime>");
      eventConstants = vm.hostToHandle({
        MISSION_STARTED,
        ACTION_PERFORMED,
        ACTION_REFUSED,
      });
      reservedEvents = vm.hostToHandle([...PREDEFINED_OBJECT_EVENTS]);
      bridge = vm.callFunction(
        runtimeFn,
        vm.undefined,
        hostObj,
        sandbox,
        eventConstants,
        reservedEvents,
      );
    } finally {
      reservedEvents?.dispose();
      eventConstants?.dispose();
      runtimeFn?.dispose();
      sandbox?.dispose();
      hostObj.dispose();
      hardenFn.dispose();
    }
  }

  function callBridge(method: string, ...args: JSValueHandle[]): JSValueHandle {
    const fn = bridge.getProp(method);
    try {
      return vm.callFunction(fn, bridge, ...args);
    } finally {
      fn.dispose();
    }
  }

  function withoutMemoryLimit<T>(fn: () => T): T {
    vm["exports"].qjs_set_memory_limit(0);
    try {
      return fn();
    } finally {
      vm["exports"].qjs_set_memory_limit(MEMORY_LIMIT_BYTES);
    }
  }

  /**
   * Empties the queue of promise reactions without running any Object Code. After a stop, what is left
   * there belongs to the stopped object and would otherwise run in the turn of the next one. With a
   * stack this small, every call of a function fails before its first line.
   */
  function discardJobs(): void {
    discardingJobs = true;
    withoutMemoryLimit(() => {
      vm["exports"].qjs_set_max_stack_size(1);
      try {
        for (;;) {
          try {
            vm.executePendingJobs();
            return;
          } catch (error) {
            if (!(error instanceof JSException)) throw error;
            error.dispose();
          }
        }
      } finally {
        vm["exports"].qjs_set_max_stack_size(DEFAULT_STACK_SIZE);
        discardingJobs = false;
      }
    });
  }

  function disableInVm(objectId: string): void {
    if (disposed) return;
    interruptBudgetEnabled = false;
    withoutMemoryLimit(() => {
      const idHandle = vm.newString(objectId);
      try {
        callBridge("disableObject", idHandle).dispose();
      } finally {
        idHandle.dispose();
      }
      vm.runGC();
    });
  }

  /** Logs what went wrong, and returns the error text if the object had to be switched off. */
  function handleGuestException(
    objectId: string,
    error: unknown,
  ): string | null {
    if (!(error instanceof JSException)) {
      const text = error instanceof Error ? error.message : String(error);
      requireHost().reportError(objectId, text);
      return null;
    }
    // Endless loops, used-up memory and texts that are too long: Object Code cannot catch these.
    const fatal = vm["isInterrupt"](error);
    const line = extractLineFromStack(error.stack ?? "", getFilename(objectId));
    const text = `${error.name}: ${error.message}`;
    error.dispose();
    if (fatal) {
      interruptBudgetEnabled = false;
      for (const identity of rejections.keys()) dropRejection(identity);
      discardJobs();
      disableInVm(objectId);
    }
    requireHost().reportError(objectId, text, {
      ...(line !== undefined ? { line } : {}),
      ...(fatal ? { disable: true } : {}),
    });
    return fatal ? text : null;
  }

  /** Reports failed promises that nobody handled, such as of an async function called without await. */
  function reportRejections(objectId: string): void {
    for (const [identity, { reason }] of rejections) {
      const idHandle = vm.newString(objectId);
      try {
        callBridge("reportRejection", idHandle, reason).dispose();
      } finally {
        idHandle.dispose();
        dropRejection(identity);
      }
    }
  }

  /** Runs code of one object and everything that follows from it, within one limit. Returns the fatal error text if stopped. */
  function runWithBudget(objectId: string, action: () => void): string | null {
    interruptCount = 0;
    workRemainder = 0;
    interruptBudgetEnabled = true;
    let fatalError: string | null = null;
    const phases = [
      action,
      () => void vm.executePendingJobs(),
      () => reportRejections(objectId),
    ];
    try {
      for (let phase = 0; phase < phases.length;) {
        try {
          phases[phase]!();
          phase += 1;
        } catch (error) {
          fatalError = handleGuestException(objectId, error);
          if (fatalError !== null) break;
          // The action has failed for good; the other phases go on with what is left.
          if (phase === 0) phase = 1;
        }
      }
    } finally {
      interruptBudgetEnabled = false;
      for (const identity of rejections.keys()) dropRejection(identity);
      withoutMemoryLimit(() => {
        callBridge("clearActiveContext").dispose();
      });
    }
    return fatalError;
  }

  function drainPendingRoutines(): void {
    for (;;) {
      if (disposed) return;
      const entry = withoutMemoryLimit(() => {
        const next = callBridge("takeNextPendingRoutine");
        if (next.isNull || next.isUndefined) {
          next.dispose();
          return null;
        }
        const objectId = next.getProp("objectId").consume((h) => h.toString());
        return { next, objectId };
      });
      if (!entry) return;
      try {
        runWithBudget(entry.objectId, () => {
          callBridge("runPendingRoutine", entry.next).dispose();
        });
      } finally {
        entry.next.dispose();
      }
    }
  }

  function compileDefinition(
    definitionId: string,
    code: readonly string[],
    objectId: string,
  ): JSValueHandle | undefined {
    const existing = compiledDefinitions.get(definitionId);
    if (existing) return existing;

    const filename = filenameForDefinition(definitionId);
    const body = `(self, on, send, action, refuse, wait, behave, log, find, mission, MISSION_STARTED, ACTION_PERFORMED, ACTION_REFUSED) {"use strict";\n${code.join("\n")}\n}`;
    runWithBudget(objectId, () => {
      // Code that closes its function too early, as in `}); …; (function () {`, would run while it is
      // compiled. What may follow a method differs from what may follow a function in brackets, so
      // such code does not compile here, where nothing runs yet.
      vm.evalCode(
        `({ code${body} })`,
        filename,
        EvalFlags.COMPILE_ONLY,
      ).dispose();
      compiledDefinitions.set(
        definitionId,
        vm.evalCode(`(function ${body})`, filename),
      );
    });
    return compiledDefinitions.get(definitionId);
  }

  return {
    initialize(mission: Mission, nextHost: ObjectCodeHost) {
      if (disposed) throw new Error("Object Code runner has been disposed");
      host = nextHost;

      // Register canonical object handles for every Object Instance (including those without code).
      for (const instance of mission.objects) {
        objectDefinitions.set(instance.id, instance.definition);
        const definition = definitionFor(mission, instance.definition);
        const idHandle = vm.newString(instance.id);
        const nameHandle = vm.newString(instance.name);
        const tagsHandle = vm.hostToHandle(instance.tags);
        const partsHandle = vm.hostToHandle(
          definition ? Object.keys(definition.parts) : [],
        );
        const ownProperties = definition
          ? Object.entries(definition.properties).map(([name, decl]) => ({
              name,
              type: decl.type,
              value: Object.hasOwn(instance.properties, name)
                ? instance.properties[name]
                : decl.default,
            }))
          : [];
        const propsHandle = vm.hostToHandle(ownProperties);
        try {
          callBridge(
            "registerObject",
            idHandle,
            nameHandle,
            tagsHandle,
            partsHandle,
            propsHandle,
          ).dispose();
        } finally {
          idHandle.dispose();
          nameHandle.dispose();
          tagsHandle.dispose();
          partsHandle.dispose();
          propsHandle.dispose();
        }
      }

      for (const instance of mission.objects) {
        const definition = definitionFor(mission, instance.definition);
        if (!definition || definition.code.length === 0) continue;

        const compiled = compileDefinition(
          instance.definition,
          definition.code,
          instance.id,
        );
        if (!compiled) continue;

        runWithBudget(instance.id, () => {
          withHandles((own) => {
            callBridge(
              "initializeObject",
              own(vm.newString(instance.id)),
              compiled,
            ).dispose();
          });
        });
        drainPendingRoutines();
      }
    },

    dispatchObjectEvent(objectId, name, sender, values) {
      if (disposed) return;
      runWithBudget(objectId, () => {
        withHandles((own) => {
          const idHandle = own(vm.newString(objectId));
          const nameHandle = own(vm.newString(name));
          const senderHandle =
            sender === null ? vm.null : own(vm.newString(sender));
          const valuesHandle = own(vm.hostToHandle(values));
          callBridge(
            "dispatchObjectEvent",
            idHandle,
            nameHandle,
            senderHandle,
            valuesHandle,
          ).dispose();
        });
      });
      drainPendingRoutines();
    },

    dispatchActionCall(call): ActionCallOutcome {
      if (disposed) {
        return { status: "refused", reason: "Object Code is switched off" };
      }
      const fatalError = runWithBudget(call.target, () => {
        withHandles((own) => {
          callBridge(
            "startActionCall",
            own(vm.newString(call.target)),
            own(vm.newString(call.action)),
            own(vm.newString(call.caller)),
            own(vm.hostToHandle(call.values)),
          ).dispose();
        });
      });
      const outcome = withoutMemoryLimit((): ActionCallOutcome => {
        const resultHandle = callBridge("finishActionCall");
        try {
          if (fatalError !== null) {
            return { status: "refused", reason: fatalError };
          }
          const status = resultHandle
            .getProp("status")
            .consume((h) => h.toString());
          if (status === "refused") {
            const reason = resultHandle
              .getProp("reason")
              .consume((h) => h.toString());
            return { status: "refused", reason };
          }
          return { status: "performed" };
        } finally {
          resultHandle.dispose();
        }
      });
      drainPendingRoutines();
      return outcome;
    },

    resumeWait({ waitId, objectId, routineId }: Waiter, value) {
      if (disposed) return;
      runWithBudget(objectId, () => {
        withHandles((own) => {
          const waitIdHandle = own(vm.newNumber(waitId));
          const objectIdHandle = own(vm.newString(objectId));
          const routineIdHandle =
            routineId === null ? vm.null : own(vm.newNumber(routineId));
          const valueHandle = own(vm.hostToHandle(value));
          callBridge(
            "resolveWait",
            waitIdHandle,
            objectIdHandle,
            routineIdHandle,
            valueHandle,
          ).dispose();
        });
      });
      drainPendingRoutines();
    },

    cancelWaits(waitIds) {
      if (disposed || waitIds.length === 0) return;
      withoutMemoryLimit(() => {
        const handle = vm.hostToHandle(waitIds);
        try {
          callBridge("cancelWaits", handle).dispose();
        } finally {
          handle.dispose();
        }
      });
    },

    disableObject(objectId) {
      disableInVm(objectId);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const fn of compiledDefinitions.values()) fn.dispose();
      compiledDefinitions.clear();
      bridge.dispose();
      vm.dispose();
      host = null;
    },
  };
}
