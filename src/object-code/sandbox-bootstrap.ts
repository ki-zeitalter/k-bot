/**
 * Bootstrap source evaluated once inside a fresh QuickJS VM.
 *
 * It wires Math.random to the Simulation's PRNG, charges work proportional to length on built-in
 * functions and iterators (ADR 0013), applies the override-mistake accessor fix so subclasses such
 * as custom Errors still work after freezing, deep-freezes globalThis and all built-ins, and
 * returns a private closure-backed bridge held only by the host.
 */
export const SANDBOX_BOOTSTRAP = `
(function bootstrap(host) {
  "use strict";

  const origFreeze = Object.freeze;
  const origDefineProperty = Object.defineProperty;
  const origGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const origGetPrototypeOf = Object.getPrototypeOf;
  const origOwnKeys = Reflect.ownKeys;
  const origIsArray = Array.isArray;
  const origIsFinite = Number.isFinite;
  const origKeys = Object.keys;
  const origObjectAssign = Object.assign;
  const origArraySlice = Array.prototype.slice;
  const origMap = Map;
  const origSet = Set;
  const origPromise = Promise;
  const origError = Error;
  const origTypeError = TypeError;
  const origJsonStringify = JSON.stringify;
  const origFunctionApply = Function.prototype.apply;
  const origHasOwn = Object.hasOwn;

  const mapGet = origMap.prototype.get;
  const mapSet = origMap.prototype.set;
  const mapDelete = origMap.prototype.delete;
  const mapForEach = origMap.prototype.forEach;
  const setHas = origSet.prototype.has;
  const setAdd = origSet.prototype.add;

  // 1. Replace Math.random with the Simulation's repeatable PRNG.
  origDefineProperty(Math, "random", {
    value: function random() {
      return host.random();
    },
    writable: false,
    enumerable: false,
    configurable: false,
  });

  // 2. Charge work proportional to input length on built-in functions and iterators (ADR 0013).
  function charge(amount) {
    if (typeof amount === "number" && amount > 0 && host.chargeWork(amount)) {
      // Trigger QuickJS's native uncatchable interrupt immediately before running the built-in.
      while (true) {}
    }
  }

  function wrapMethod(target, key, measure) {
    const desc = origGetOwnPropertyDescriptor(target, key);
    if (!desc || typeof desc.value !== "function" || !desc.configurable) return;
    const orig = desc.value;
    origDefineProperty(target, key, {
      writable: desc.writable,
      enumerable: desc.enumerable,
      configurable: desc.configurable,
      value: function wrappedMethod() {
        charge(measure(this, arguments));
        return origFunctionApply.call(orig, this, arguments);
      },
    });
  }

  function lengthOf(value) {
    if (value == null) return 0;
    const len = Number(value.length);
    return len > 0 ? len : 0;
  }

  function sizeOf(value) {
    if (value == null) return 0;
    const size = Number(value.size);
    return size > 0 ? size : 0;
  }

  const arrayMethods = [
    "sort", "toSorted", "reverse", "toReversed", "fill", "copyWithin",
    "splice", "toSpliced", "slice", "flat", "flatMap", "map", "filter",
    "forEach", "reduce", "reduceRight", "every", "some", "find", "findIndex",
    "findLast", "findLastIndex", "includes", "indexOf", "lastIndexOf",
    "join", "toString", "toLocaleString", "entries", "keys", "values",
  ];
  for (let i = 0; i < arrayMethods.length; i++) {
    wrapMethod(Array.prototype, arrayMethods[i], (self) => lengthOf(self));
  }
  wrapMethod(Array.prototype, Symbol.iterator, (self) => lengthOf(self));
  wrapMethod(Array.prototype, "concat", (self, args) => {
    let total = lengthOf(self);
    for (let i = 0; i < args.length; i++) {
      total += origIsArray(args[i]) ? lengthOf(args[i]) : 1;
    }
    return total;
  });
  wrapMethod(Array, "from", (_self, args) => {
    const src = args[0];
    return src == null ? 0 : Math.max(lengthOf(src), sizeOf(src));
  });

  const typedArrayProto = origGetPrototypeOf(Uint8Array.prototype);
  const typedArrayMethods = [
    "sort", "toSorted", "reverse", "toReversed", "fill", "copyWithin",
    "set", "slice", "map", "filter", "forEach", "reduce", "reduceRight",
    "every", "some", "find", "findIndex", "findLast", "findLastIndex",
    "includes", "indexOf", "lastIndexOf", "join", "entries", "keys", "values",
  ];
  for (let i = 0; i < typedArrayMethods.length; i++) {
    wrapMethod(typedArrayProto, typedArrayMethods[i], (self) => lengthOf(self));
  }
  wrapMethod(typedArrayProto, Symbol.iterator, (self) => lengthOf(self));

  const stringMethods = [
    "split", "replace", "replaceAll", "match", "matchAll", "search",
    "slice", "substring", "toLowerCase", "toUpperCase", "trim",
    "trimStart", "trimEnd", "includes", "indexOf", "lastIndexOf",
  ];
  for (let i = 0; i < stringMethods.length; i++) {
    wrapMethod(String.prototype, stringMethods[i], (self) => lengthOf(self));
  }
  wrapMethod(String.prototype, Symbol.iterator, (self) => lengthOf(self));
  wrapMethod(String.prototype, "repeat", (self, args) => {
    const count = Number(args[0]);
    if (!origIsFinite(count) || count <= 0) return 0;
    return Math.max(1, lengthOf(self)) * count;
  });
  wrapMethod(String.prototype, "padStart", (self, args) =>
    Math.max(lengthOf(self), Number(args[0]) || 0),
  );
  wrapMethod(String.prototype, "padEnd", (self, args) =>
    Math.max(lengthOf(self), Number(args[0]) || 0),
  );

  wrapMethod(RegExp.prototype, "exec", (_self, args) => lengthOf(args[0]));
  wrapMethod(RegExp.prototype, "test", (_self, args) => lengthOf(args[0]));

  const collectionMethods = ["forEach", "entries", "keys", "values"];
  for (let i = 0; i < collectionMethods.length; i++) {
    wrapMethod(origMap.prototype, collectionMethods[i], (self) => sizeOf(self));
    wrapMethod(origSet.prototype, collectionMethods[i], (self) => sizeOf(self));
  }
  wrapMethod(origMap.prototype, Symbol.iterator, (self) => sizeOf(self));
  wrapMethod(origSet.prototype, Symbol.iterator, (self) => sizeOf(self));

  const objectScanMethods = [
    "keys", "values", "entries", "getOwnPropertyNames", "getOwnPropertySymbols",
  ];
  for (let i = 0; i < objectScanMethods.length; i++) {
    wrapMethod(Object, objectScanMethods[i], (_self, args) =>
      args[0] != null && typeof args[0] === "object" ? origKeys(args[0]).length : 0,
    );
  }
  wrapMethod(Object, "fromEntries", (_self, args) =>
    args[0] == null ? 0 : Math.max(lengthOf(args[0]), sizeOf(args[0])),
  );
  wrapMethod(Object, "assign", (_self, args) => {
    let total = 0;
    for (let i = 1; i < args.length; i++) {
      if (args[i] != null && typeof args[i] === "object") {
        total += origKeys(args[i]).length;
      }
    }
    return total;
  });

  wrapMethod(JSON, "parse", (_self, args) => lengthOf(args[0]));
  const origStringifyDesc = origGetOwnPropertyDescriptor(JSON, "stringify");
  if (origStringifyDesc && origStringifyDesc.configurable) {
    origDefineProperty(JSON, "stringify", {
      writable: false,
      enumerable: false,
      configurable: false,
      value: function stringify(value, replacer, space) {
        const result = origJsonStringify(value, replacer, space);
        if (typeof result === "string") charge(result.length);
        return result;
      },
    });
  }

  // 3. Apply override-mistake accessors before freezing (ADR 0013).
  const overrideNames = [
    "constructor", "toString", "valueOf", "toLocaleString",
    "name", "message", "stack", "cause", "toJSON",
  ];
  function enableOverrides(proto) {
    if (!proto) return;
    for (let i = 0; i < overrideNames.length; i++) {
      const key = overrideNames[i];
      const desc = origGetOwnPropertyDescriptor(proto, key);
      if (!desc || !desc.configurable || !("value" in desc)) continue;
      const originalValue = desc.value;
      origDefineProperty(proto, key, {
        enumerable: desc.enumerable,
        configurable: false,
        get() {
          return originalValue;
        },
        set(value) {
          if (this === proto) {
            throw new origTypeError(
              "Cannot assign to read only property '" + key + "'",
            );
          }
          origDefineProperty(this, key, {
            value,
            writable: true,
            enumerable: true,
            configurable: true,
          });
        },
      });
    }
  }

  const overridePrototypes = [
    Object.prototype,
    Function.prototype,
    Array.prototype,
    String.prototype,
    Number.prototype,
    Boolean.prototype,
    RegExp.prototype,
    origMap.prototype,
    origSet.prototype,
    origPromise.prototype,
    origError.prototype,
    origTypeError.prototype,
    RangeError.prototype,
    ReferenceError.prototype,
    SyntaxError.prototype,
    URIError.prototype,
    EvalError.prototype,
    AggregateError.prototype,
    typeof InternalError === "function" ? InternalError.prototype : null,
    typeof SuppressedError === "function" ? SuppressedError.prototype : null,
  ];
  for (let i = 0; i < overridePrototypes.length; i++) {
    enableOverrides(overridePrototypes[i]);
  }

  // 4. Deep-freeze globalThis and all reachable built-ins & hidden intrinsics.
  const visited = new origSet();
  function deepFreeze(value) {
    if (value === null || (typeof value !== "object" && typeof value !== "function")) {
      return;
    }
    if (setHas.call(visited, value)) return;
    setAdd.call(visited, value);

    const proto = origGetPrototypeOf(value);
    if (proto !== null) deepFreeze(proto);

    const keys = origOwnKeys(value);
    for (let i = 0; i < keys.length; i++) {
      const desc = origGetOwnPropertyDescriptor(value, keys[i]);
      if (!desc) continue;
      if ("value" in desc) {
        deepFreeze(desc.value);
      } else {
        deepFreeze(desc.get);
        deepFreeze(desc.set);
      }
    }
    origFreeze(value);
  }

  const hiddenIntrinsics = [
    globalThis,
    origGetPrototypeOf(async function () {}),
    origGetPrototypeOf(function* () {}),
    origGetPrototypeOf(async function* () {}),
    origGetPrototypeOf((function* () {})()),
    origGetPrototypeOf((async function* () {})()),
    origGetPrototypeOf(Uint8Array),
    typedArrayProto,
    origGetPrototypeOf([][Symbol.iterator]()),
    origGetPrototypeOf(""[Symbol.iterator]()),
    origGetPrototypeOf(new origMap()[Symbol.iterator]()),
    origGetPrototypeOf(new origSet()[Symbol.iterator]()),
    origGetPrototypeOf("".matchAll(/a/g)),
  ];
  for (let i = 0; i < hiddenIntrinsics.length; i++) {
    deepFreeze(hiddenIntrinsics[i]);
  }

  // 5. Private per-Mission state & bridge (never reachable from globalThis).
  const MISSION_STARTED = "mission started";
  const objects = new origMap();
  const pendingWaits = new origMap();
  const pendingRoutines = [];
  let activeObjectId = null;
  let activeRoutineId = null;

  function formatValue(value) {
    if (typeof value === "string") return value;
    if (
      value === null ||
      value === undefined ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      typeof value === "bigint" ||
      typeof value === "symbol"
    ) {
      return String(value);
    }
    try {
      return origJsonStringify(value);
    } catch {
      return String(value);
    }
  }

  function formatError(err) {
    if (err && typeof err === "object") {
      const name = typeof err.name === "string" ? err.name : "Error";
      const message = typeof err.message === "string" ? err.message : String(err);
      const stack = typeof err.stack === "string" ? err.stack : "";
      return { text: name + ": " + message, stack };
    }
    return { text: String(err), stack: "" };
  }

  function reportGuestError(objectId, err) {
    const info = formatError(err);
    host.reportError(objectId, info.text, info.stack);
  }

  function trackWait(objectId, waitId) {
    return new origPromise((resolve) => {
      mapSet.call(pendingWaits, waitId, { objectId, resolve });
    });
  }

  function validatePlace(place) {
    if (place === null || typeof place !== "object" || origIsArray(place)) {
      throw new origTypeError("moveTo expects a place object");
    }
    const target = {};
    const axes = ["x", "y", "z"];
    for (let i = 0; i < axes.length; i++) {
      const axis = axes[i];
      if (origHasOwn(place, axis) && place[axis] !== undefined) {
        const value = place[axis];
        if (typeof value !== "number" || !origIsFinite(value)) {
          throw new origTypeError(
            "moveTo coordinate '" + axis + "' must be a finite number",
          );
        }
        target[axis] = value;
      }
    }
    return target;
  }

  function createObjectScope(objectId, partNames) {
    const listeners = [];
    const entry = {
      objectId,
      listeners,
      currentRoutineId: null,
      disabled: false,
    };
    mapSet.call(objects, objectId, entry);

    function registerListener(name, handler, selfOnly) {
      if (typeof name !== "string" || name.length === 0) {
        throw new origTypeError("Event name must be a non-empty string");
      }
      if (typeof handler !== "function") {
        throw new origTypeError("Event handler must be a function");
      }
      listeners.push({ name, handler, selfOnly });
      host.registerListener(objectId, name, selfOnly);
    }

    const on = origFreeze(function on(name, handler) {
      registerListener(name, handler, false);
    });

    const selfOn = origFreeze(function on(name, handler) {
      registerListener(name, handler, true);
    });

    const wait = origFreeze(function wait(seconds) {
      if (typeof seconds !== "number" || !origIsFinite(seconds)) {
        throw new origTypeError("wait expects a finite number of seconds");
      }
      const routineId = activeObjectId === objectId ? activeRoutineId : null;
      const waitId = host.startWait(objectId, routineId, seconds);
      return trackWait(objectId, waitId);
    });

    const behave = origFreeze(function behave(routine) {
      if (typeof routine !== "function") {
        throw new origTypeError("behave expects a function");
      }
      const routineId = host.beginRoutine(objectId);
      entry.currentRoutineId = routineId;
      pendingRoutines.push({ objectId, routineId, routine });
    });

    const log = origFreeze(function log() {
      let text = "";
      for (let i = 0; i < arguments.length; i++) {
        if (i > 0) text += " ";
        text += formatValue(arguments[i]);
      }
      const stack = new origError().stack || "";
      host.log(objectId, text, stack);
    });

    const partsObj = {};
    for (let i = 0; i < partNames.length; i++) {
      const partName = partNames[i];
      const moveTo = origFreeze(function moveTo(place, seconds) {
        const target = validatePlace(place);
        if (typeof seconds !== "number" || !origIsFinite(seconds) || seconds < 0) {
          throw new origTypeError("moveTo expects a non-negative number of seconds");
        }
        const routineId = activeObjectId === objectId ? activeRoutineId : null;
        const waitId = host.startPartMove(
          objectId,
          routineId,
          partName,
          target,
          seconds,
        );
        return trackWait(objectId, waitId);
      });
      partsObj[partName] = origFreeze({ moveTo });
    }
    origFreeze(partsObj);

    const selfObj = origFreeze({
      on: selfOn,
      parts: partsObj,
    });

    return { self: selfObj, on, wait, behave, log };
  }

  function invokeSafely(objectId, fn, arg) {
    try {
      const result = arg === undefined ? fn() : fn(arg);
      if (result && typeof result.then === "function") {
        result.then(undefined, (err) => {
          reportGuestError(objectId, err);
        });
      }
    } catch (err) {
      reportGuestError(objectId, err);
    }
  }

  return origFreeze({
    initializeObject(objectId, partNames, compiledFn) {
      const scope = createObjectScope(objectId, partNames);
      activeObjectId = objectId;
      activeRoutineId = null;
      try {
        compiledFn(
          scope.self,
          scope.on,
          scope.wait,
          scope.behave,
          scope.log,
          MISSION_STARTED,
        );
      } catch (err) {
        reportGuestError(objectId, err);
      } finally {
        activeObjectId = null;
        activeRoutineId = null;
      }
    },

    dispatchEvent(objectId, eventName, senderId, values) {
      const entry = mapGet.call(objects, objectId);
      if (!entry || entry.disabled) return;
      const snapshot = origArraySlice.call(entry.listeners);
      const eventObj = origFreeze(origObjectAssign({ sender: senderId }, values));
      activeObjectId = objectId;
      activeRoutineId = null;
      try {
        for (let i = 0; i < snapshot.length; i++) {
          const listener = snapshot[i];
          if (listener.name !== eventName) continue;
          if (listener.selfOnly && senderId !== objectId) continue;
          invokeSafely(objectId, listener.handler, eventObj);
        }
      } finally {
        activeObjectId = null;
        activeRoutineId = null;
      }
    },

    resolveWait(waitId, objectId, routineId, value) {
      const record = mapGet.call(pendingWaits, waitId);
      if (!record) return;
      mapDelete.call(pendingWaits, waitId);
      const entry = mapGet.call(objects, objectId);
      if (!entry || entry.disabled) return;
      if (routineId !== null && entry.currentRoutineId !== routineId) return;
      activeObjectId = objectId;
      activeRoutineId = routineId;
      record.resolve(value);
    },

    clearActiveContext() {
      activeObjectId = null;
      activeRoutineId = null;
    },

    takeNextPendingRoutine() {
      while (pendingRoutines.length > 0) {
        const next = pendingRoutines.shift();
        const entry = mapGet.call(objects, next.objectId);
        if (!entry || entry.disabled) continue;
        if (entry.currentRoutineId !== next.routineId) continue;
        return next;
      }
      return null;
    },

    runPendingRoutine(next) {
      activeObjectId = next.objectId;
      activeRoutineId = next.routineId;
      invokeSafely(next.objectId, next.routine, undefined);
    },

    cancelWaits(waitIds) {
      for (let i = 0; i < waitIds.length; i++) {
        mapDelete.call(pendingWaits, waitIds[i]);
      }
    },

    disableObject(objectId) {
      const entry = mapGet.call(objects, objectId);
      if (entry) {
        entry.disabled = true;
        entry.listeners.length = 0;
        mapDelete.call(objects, objectId);
      }
      const toDelete = [];
      mapForEach.call(pendingWaits, (record, waitId) => {
        if (record.objectId === objectId) toDelete.push(waitId);
      });
      for (let i = 0; i < toDelete.length; i++) {
        mapDelete.call(pendingWaits, toDelete[i]);
      }
    },
  });
})
`;
