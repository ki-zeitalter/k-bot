/**
 * Bootstrap source evaluated once inside a fresh QuickJS VM.
 *
 * It wires Math.random to the Simulation's PRNG, makes built-in functions count the length of what
 * they go through (ADR 0013), keeps track of the Routine that waiting code belongs to, applies the
 * override-mistake accessor fix so subclasses such as custom Errors still work after freezing,
 * deep-freezes globalThis and all built-ins, and returns a private closure-backed bridge held only
 * by the host.
 *
 * Operators and syntax cannot be made to count: a loop around `+text`, `a === b`, `{ ...list }` or
 * `for (const key in list)` with very long texts or lists counts only its own rounds.
 */
export const SANDBOX_BOOTSTRAP = `
(function bootstrap(host, EVENT_CONSTANTS, RESERVED_EVENTS) {
  "use strict";

  const MISSION_STARTED = EVENT_CONSTANTS.MISSION_STARTED;
  const ACTION_PERFORMED = EVENT_CONSTANTS.ACTION_PERFORMED;
  const ACTION_REFUSED = EVENT_CONSTANTS.ACTION_REFUSED;

  const origFreeze = Object.freeze;
  const origDefineProperty = Object.defineProperty;
  const origGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const origGetPrototypeOf = Object.getPrototypeOf;
  const origOwnKeys = Reflect.ownKeys;
  const origApply = Reflect.apply;
  const origConstruct = Reflect.construct;
  const origNumber = Number;
  const origProxy = Proxy;
  const origIsArray = Array.isArray;
  const origIsFinite = Number.isFinite;
  const origArraySlice = Array.prototype.slice;
  const origMap = Map;
  const origSet = Set;
  const origPromise = Promise;
  const origError = Error;
  const origTypeError = TypeError;
  const origJsonStringify = JSON.stringify;
  const origHasOwn = Object.hasOwn;
  const origHypot = Math.hypot;

  const mapGet = origMap.prototype.get;
  const mapSet = origMap.prototype.set;
  const mapDelete = origMap.prototype.delete;
  const mapClear = origMap.prototype.clear;
  const mapForEach = origMap.prototype.forEach;
  const setHas = origSet.prototype.has;
  const setAdd = origSet.prototype.add;

  // 1. Replace Math.random with the Simulation's repeatable PRNG.
  origDefineProperty(Math, "random", {
    value: {
      random() {
        return host.random();
      },
    }.random,
    writable: false,
    enumerable: false,
    configurable: false,
  });

  // 2. Charge work proportional to length on built-in functions and iterators (ADR 0013).
  // Every built-in function counts unless it is listed as constant-time, so that one that is
  // forgotten, or new in an update of the interpreter, counts too much instead of not at all.
  function charge(amount) {
    if (typeof amount === "number" && amount > 0 && host.chargeWork(amount)) {
      // Trigger QuickJS's native uncatchable interrupt immediately before running the built-in.
      while (true) {}
    }
  }

  function positive(value) {
    const number = typeof value === "number" ? value : origNumber(value);
    return number > 0 ? number : 0;
  }

  /** Length of a text, list, Map, Set or buffer. 0 for anything else. */
  function lengthOf(value) {
    if (typeof value === "string") return value.length;
    if (value === null || typeof value !== "object") return 0;
    if (value.length !== undefined) return positive(value.length);
    if (value.size !== undefined) return positive(value.size);
    return positive(value.byteLength);
  }

  function keyCount(value) {
    return value !== null && typeof value === "object" ? origOwnKeys(value).length : 0;
  }

  function argumentLengths(args) {
    let total = args.length;
    for (let i = 0; i < args.length; i++) total += lengthOf(args[i]);
    return total;
  }

  function measureAll(self, args) {
    return lengthOf(self) + argumentLengths(args);
  }

  /** Lists inside the list, down to the depth that flat() goes. */
  function nestedLength(list, depth) {
    const length = lengthOf(list);
    charge(length);
    if (!(depth > 0)) return;
    for (let i = 0; i < length; i++) {
      if (origIsArray(list[i])) nestedLength(list[i], depth - 1);
    }
  }

  // Moving the elements of a list by one place is so fast that one element counts as one round of a
  // loop. Everywhere else it counts as about ten.
  const measureShift = (self, args) => lengthOf(self) / 10 + args.length;
  const measureFirstKeys = (_self, args) => keyCount(args[0]);
  const measureSecondKeys = (_self, args) => keyCount(args[1]);
  const measureFirst = (_self, args) => lengthOf(args[0]);
  const measurePad = (self, args) => Math.max(lengthOf(self), positive(args[0]));

  const wrappers = new origMap();
  function wrapFunction(orig, measure) {
    const known = mapGet.call(wrappers, orig);
    if (known) return known;
    // A method, unlike a function, cannot be called with "new".
    const { wrapped } = {
      wrapped() {
        const before = measure(this, arguments);
        charge(before);
        const result = origApply(orig, this, arguments);
        // The result can be longer than what went in, as with flat() or join().
        if (typeof result === "string" || origIsArray(result)) {
          charge(result.length - (before || 0));
        }
        return result;
      },
    };
    mapSet.call(wrappers, orig, wrapped);
    return wrapped;
  }

  function replaceValue(target, key, value) {
    const desc = origGetOwnPropertyDescriptor(target, key);
    origDefineProperty(target, key, {
      writable: desc.writable,
      enumerable: desc.enumerable,
      configurable: desc.configurable,
      value,
    });
  }

  /** Makes all functions of an object count, except constructors and those named as constant-time. */
  function wrapAll(target, constantTime, special) {
    const keys = origOwnKeys(target);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (key === "constructor" || constantTime.includes(key)) continue;
      const desc = origGetOwnPropertyDescriptor(target, key);
      if (typeof desc.value !== "function" || !desc.configurable) continue;
      if (origHasOwn(desc.value, "prototype")) continue;
      const measure =
        special && origHasOwn(special, key) ? special[key] : measureAll;
      replaceValue(target, key, wrapFunction(desc.value, measure));
    }
  }

  const typedArray = origGetPrototypeOf(Uint8Array);
  const typedArrayProto = typedArray.prototype;
  const typedArrays = [
    Uint8ClampedArray, Int8Array, Uint8Array, Int16Array, Uint16Array,
    Int32Array, Uint32Array, BigInt64Array, BigUint64Array, Float16Array,
    Float32Array, Float64Array,
  ];
  // Looked up before anything is wrapped, because they are built with wrapped functions.
  const functionConstructors = [
    Function,
    origGetPrototypeOf(async function () {}).constructor,
    origGetPrototypeOf(function* () {}).constructor,
    origGetPrototypeOf(async function* () {}).constructor,
  ];

  /** Counts each value it visits, because some leave no trace in the result. */
  const { stringify } = {
    stringify(value, replacer, space) {
      const replace =
        typeof replacer === "function" || origIsArray(replacer)
          ? replacer
          : (_key, entry) => entry;
      const result = origJsonStringify(value, replace, space);
      const perObject = origIsArray(replacer) ? 1 + replacer.length : 1;
      if (typeof result === "string") charge(result.length * perObject);
      return result;
    },
  };

  const origExec = RegExp.prototype.exec;
  /** Counts only the piece of text searched, because replace() and others call it for each match. */
  const { exec } = {
    exec(text) {
      const from = this.global || this.sticky ? positive(this.lastIndex) : 0;
      const match = origApply(origExec, this, [text]);
      const to = match ? match.index + match[0].length : lengthOf(text);
      charge(Math.max(1, to - from));
      return match;
    },
  };

  // The functions of Math, Promise, WeakMap, WeakSet, DataView and the like take constant time, or go
  // through a list with its iterator, which counts. Endless calculations with BigInt cannot be
  // counted anyway (ADR 0013).
  wrapAll(globalThis, []);
  wrapAll(Array, ["isArray"]);
  wrapAll(Array.prototype, ["at", "push", "pop"], {
    shift: measureShift,
    unshift: measureShift,
    flat(self, args) {
      nestedLength(self, args[0] === undefined ? 1 : positive(args[0]));
      return 0;
    },
  });
  wrapAll(typedArray, []);
  wrapAll(typedArrayProto, ["at", "subarray"]);
  for (let i = 0; i < typedArrays.length; i++) {
    wrapAll(typedArrays[i], []);
    wrapAll(typedArrays[i].prototype, []);
  }
  wrapAll(ArrayBuffer, ["isView"]);
  wrapAll(ArrayBuffer.prototype, []);
  wrapAll(SharedArrayBuffer.prototype, []);
  wrapAll(String, []);
  wrapAll(
    String.prototype,
    ["at", "charAt", "charCodeAt", "codePointAt", "toString", "valueOf"],
    {
      startsWith: measureFirst,
      endsWith: measureFirst,
      repeat: (self, args) => Math.max(1, lengthOf(self)) * positive(args[0]),
      padStart: measurePad,
      padEnd: measurePad,
    },
  );
  wrapAll(Symbol, []);
  wrapAll(origNumber, ["isNaN", "isFinite", "isInteger", "isSafeInteger"]);
  wrapAll(RegExp, []);
  replaceValue(RegExp.prototype, "exec", exec);
  // test() calls exec(), which counts.
  wrapAll(RegExp.prototype, ["exec", "test"]);
  const mapConstantTime = [
    "get", "set", "has", "add", "delete", "getOrInsert", "getOrInsertComputed",
  ];
  wrapAll(origMap, []);
  wrapAll(origMap.prototype, mapConstantTime);
  wrapAll(origSet.prototype, mapConstantTime);
  wrapAll(Iterator.prototype, [Symbol.iterator]);
  wrapAll(Function.prototype, ["call", "bind"]);
  wrapAll(Reflect, [
    "defineProperty", "deleteProperty", "get", "getOwnPropertyDescriptor",
    "getPrototypeOf", "has", "isExtensible", "preventExtensions", "set",
    "setPrototypeOf",
  ], { ownKeys: measureFirstKeys });
  wrapAll(
    Object,
    [
      "is", "hasOwn", "getPrototypeOf", "setPrototypeOf", "defineProperty",
      "getOwnPropertyDescriptor", "isExtensible", "preventExtensions",
    ],
    {
      keys: measureFirstKeys,
      values: measureFirstKeys,
      entries: measureFirstKeys,
      getOwnPropertyNames: measureFirstKeys,
      getOwnPropertySymbols: measureFirstKeys,
      getOwnPropertyDescriptors: measureFirstKeys,
      seal: measureFirstKeys,
      freeze: measureFirstKeys,
      isSealed: measureFirstKeys,
      isFrozen: measureFirstKeys,
      create: measureSecondKeys,
      defineProperties: measureSecondKeys,
      assign(_self, args) {
        let total = args.length;
        for (let i = 1; i < args.length; i++) total += keyCount(args[i]);
        return total;
      },
    },
  );
  replaceValue(JSON, "stringify", stringify);
  wrapAll(JSON, ["stringify", "isRawJSON"]);

  // Constructors that fill memory or read a text. Map, Set and others use the iterator of the list.
  function measureConstructor(args) {
    const first = args[0];
    return typeof first === "number" ? positive(first) : argumentLengths(args);
  }
  function countConstructor(orig, measure) {
    const counting = new origProxy(orig, {
      apply(target, self, args) {
        charge(measure(args));
        return origApply(target, self, args);
      },
      construct(target, args, newTarget) {
        charge(measure(args));
        return origConstruct(target, args, newTarget);
      },
    });
    replaceValue(orig.prototype, "constructor", counting);
    if (origHasOwn(globalThis, orig.name)) {
      replaceValue(globalThis, orig.name, counting);
    }
    return counting;
  }
  const counted = [Array, ArrayBuffer, SharedArrayBuffer].concat(typedArrays);
  const countedConstructors = new origSet();
  for (let i = 0; i < counted.length; i++) {
    setAdd.call(countedConstructors, countConstructor(counted[i], measureConstructor));
  }
  const readers = [origNumber, BigInt, RegExp].concat(functionConstructors);
  for (let i = 0; i < readers.length; i++) {
    countConstructor(readers[i], argumentLengths);
  }
  // Functions such as map() create their result with the constructor of the list. They have counted
  // already, so they get the original one, which "undefined" stands for.
  const withSpecies = [counted[0], ArrayBuffer, typedArray];
  for (let i = 0; i < withSpecies.length; i++) {
    origDefineProperty(withSpecies[i], Symbol.species, {
      configurable: true,
      get() {
        return setHas.call(countedConstructors, this) ? undefined : this;
      },
    });
  }

  // 2b. Waiting code goes on in the Routine in which it began to wait, whoever ends the waiting.
  // The interpreter reads "constructor" of a promise exactly once when code awaits it, just before it
  // registers the code to go on. A reaction registered there runs right before that code.
  // Code that awaits something other than a promise stays in the Routine that ran last, which
  // differs only if code of several Routines runs in the same turn.
  const promiseProto = origPromise.prototype;
  const origThen = promiseProto.then;
  const origResolve = origPromise.resolve;
  let activeEntry = null;
  let activeRoutineId = null;
  /** Whether the running code went on although its Routine has ended. */
  let activeHasEnded = false;
  let isOwnRead = false;

  function isReplaced(routineId) {
    return routineId !== null && activeEntry?.currentRoutineId !== routineId;
  }

  function enterRoutine(routineId) {
    activeRoutineId = routineId;
    activeHasEnded = isReplaced(routineId);
  }

  function withOwnRead(fn, self, args) {
    isOwnRead = true;
    try {
      return origApply(fn, self, args);
    } finally {
      isOwnRead = false;
    }
  }

  function inSameRoutine(callback) {
    if (typeof callback !== "function") return callback;
    const routineId = activeRoutineId;
    return (value) => {
      enterRoutine(routineId);
      return callback(value);
    };
  }

  replaceValue(promiseProto, "then", {
    then(onFulfilled, onRejected) {
      return withOwnRead(origThen, this, [
        inSameRoutine(onFulfilled),
        inSameRoutine(onRejected),
      ]);
    },
  }.then);
  replaceValue(origPromise, "resolve", {
    resolve(value) {
      return withOwnRead(origResolve, this, [value]);
    },
  }.resolve);
  const origQueueMicrotask = queueMicrotask;
  replaceValue(globalThis, "queueMicrotask", {
    queueMicrotask(callback) {
      return origQueueMicrotask(inSameRoutine(callback));
    },
  }.queueMicrotask);

  function beforeAwait(promise) {
    if (isOwnRead || promise === promiseProto) return;
    const routineId = activeRoutineId;
    const restore = () => enterRoutine(routineId);
    try {
      withOwnRead(origThen, promise, [restore, restore]);
    } catch {
      // Not a promise, only an object that inherits from one.
    }
  }

  // 3. Apply override-mistake accessors before freezing (ADR 0013).
  const overrideNames = [
    "constructor", "toString", "valueOf", "toLocaleString",
    "name", "message", "stack", "cause", "toJSON",
  ];
  function enableOverrides(proto, beforeRead) {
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
          if (key === "constructor") beforeRead?.(this);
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
  enableOverrides(promiseProto, beforeAwait);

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
    origGetPrototypeOf([].values().map((value) => value)),
    origGetPrototypeOf(Iterator.from({ next() {} })),
    origGetPrototypeOf(Iterator.concat([])),
    origGetPrototypeOf(Iterator.zip([])),
  ];
  for (let i = 0; i < hiddenIntrinsics.length; i++) {
    deepFreeze(hiddenIntrinsics[i]);
  }

  // 5. Private per-Mission state & bridge (never reachable from globalThis).
  const reservedEventSet = new origSet(RESERVED_EVENTS);
  const objects = new origMap();
  const disabledObjectSet = new origSet();
  const missionObjectIds = new origSet();
  const handles = new origMap();
  const handleIds = new origMap();
  const pendingWaits = new origMap();
  const pendingRoutines = [];
  const refusalSentinel = origFreeze({});
  let activeAction = null;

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
      return stringify(value);
    } catch {
      return String(value);
    }
  }

  function formatError(err) {
    try {
      if (err && typeof err === "object") {
        const name = typeof err.name === "string" ? err.name : "Error";
        const message = typeof err.message === "string" ? err.message : String(err);
        const stack = typeof err.stack === "string" ? err.stack : "";
        return { text: name + ": " + message, stack };
      }
      return { text: String(err), stack: "" };
    } catch {
      return { text: "Error that cannot be shown as text", stack: "" };
    }
  }

  function reportGuestError(objectId, err) {
    const info = formatError(err);
    charge(info.text.length + info.stack.length);
    host.reportError(objectId, info.text, info.stack);
    return info.text;
  }

  function trackWait(objectId, waitId) {
    // Once an Object Action handler waits for the first time, it is performed and can no longer refuse.
    if (
      activeAction &&
      !activeAction.settled &&
      activeAction.objectId === objectId &&
      activeRoutineId === null
    ) {
      activeAction.settled = true;
    }
    return new origPromise((resolve) => {
      mapSet.call(pendingWaits, waitId, { objectId, resolve });
    });
  }

  /** What an ended Routine gets when it wants to wait: it never goes on. */
  function waitForever() {
    return new origPromise(() => {});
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

  function serializeValues(values) {
    if (values === undefined) return "{}";
    if (values === null || typeof values !== "object" || origIsArray(values)) {
      throw new origTypeError(
        "Object Event and Object Action values must be a plain object",
      );
    }
    const json = stringify(values);
    return typeof json === "string" ? json : "{}";
  }

  function cloneFrozenValue(value) {
    if (value === null || typeof value !== "object") return value;
    if (origIsArray(value)) {
      const list = [];
      for (let i = 0; i < value.length; i++) {
        list.push(cloneFrozenValue(value[i]));
      }
      return origFreeze(list);
    }
    const copy = {};
    const keys = origOwnKeys(value);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      origDefineProperty(copy, key, {
        value: cloneFrozenValue(value[key]),
        writable: false,
        enumerable: true,
        configurable: false,
      });
    }
    return origFreeze(copy);
  }

  function buildFrozenPayload(values, extra) {
    const payload = {};
    if (values !== null && typeof values === "object") {
      const keys = origOwnKeys(values);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (origHasOwn(extra, key)) continue;
        origDefineProperty(payload, key, {
          value: cloneFrozenValue(values[key]),
          writable: false,
          enumerable: true,
          configurable: false,
        });
      }
    }
    const extraKeys = origOwnKeys(extra);
    for (let i = 0; i < extraKeys.length; i++) {
      const key = extraKeys[i];
      origDefineProperty(payload, key, {
        value: extra[key],
        writable: false,
        enumerable: true,
        configurable: false,
      });
    }
    return origFreeze(payload);
  }

  function clearPendingWaitsFor(objectId) {
    mapForEach.call(pendingWaits, (record, waitId) => {
      if (record.objectId === objectId) mapDelete.call(pendingWaits, waitId);
    });
  }

  function clearPendingRoutinesFor(objectId) {
    for (let i = pendingRoutines.length - 1; i >= 0; i--) {
      if (pendingRoutines[i].objectId === objectId) {
        pendingRoutines.splice(i, 1);
      }
    }
  }

  function registerListenerFor(objectId, name, handler, selfOnly) {
    if (typeof name !== "string" || name.length === 0) {
      throw new origTypeError("The name of an Object Event must be a non-empty string");
    }
    if (typeof handler !== "function") {
      throw new origTypeError("The handler of an Object Event must be a function");
    }
    const entry = mapGet.call(objects, objectId);
    if (!entry || entry.disabled || entry.removed || activeHasEnded) return;
    entry.listeners.push({ name, handler, selfOnly });
    host.registerListener(objectId, name, selfOnly);
  }

  function defineFrozenAccessor(target, name, getter, setter, configurable) {
    origDefineProperty(target, name, {
      get: origFreeze(getter),
      set: setter ? origFreeze(setter) : undefined,
      enumerable: true,
      configurable: Boolean(configurable),
    });
  }

  function defineOwnPropertyOnHandle(handle, prop) {
    if (prop.type === "reference") {
      const targetId = typeof prop.value === "string" ? prop.value : null;
      defineFrozenAccessor(handle, prop.name, () => {
        if (!targetId || !setHas.call(missionObjectIds, targetId)) return null;
        return mapGet.call(handles, targetId) ?? null;
      });
      return;
    }
    if (prop.type === "references") {
      const targetIds = origIsArray(prop.value)
        ? origArraySlice.call(prop.value)
        : [];
      let cached = null;
      defineFrozenAccessor(handle, prop.name, () => {
        if (cached === null) {
          const list = [];
          for (let i = 0; i < targetIds.length; i++) {
            const id = targetIds[i];
            if (typeof id === "string" && setHas.call(missionObjectIds, id)) {
              const target = mapGet.call(handles, id);
              if (target) list.push(target);
            }
          }
          cached = origFreeze(list);
        }
        return cached;
      });
      return;
    }
    origDefineProperty(handle, prop.name, {
      value: cloneFrozenValue(prop.value),
      writable: false,
      enumerable: true,
      configurable: false,
    });
  }

  function freezePosition(pos) {
    if (!pos) return origFreeze({ x: 0, y: 0, z: 0 });
    return origFreeze({ x: pos.x, y: pos.y, z: pos.z });
  }

  function freezePartLight(light) {
    if (!light) return null;
    return origFreeze({
      color: light.color,
      strength: light.strength,
      range: light.range,
      flashing: light.flashing,
    });
  }

  function validatePartLight(value) {
    if (value === null) return null;
    if (typeof value !== "object" || origIsArray(value)) {
      throw new origTypeError("Part light must be an object or null");
    }
    const color = value.color;
    if (typeof color !== "string" || color.length === 0) {
      throw new origTypeError("Part light color must be a non-empty string");
    }
    const strength = value.strength;
    if (typeof strength !== "number" || !origIsFinite(strength) || strength < 0) {
      throw new origTypeError("Part light strength must be a non-negative finite number");
    }
    const range = value.range;
    if (typeof range !== "number" || !origIsFinite(range) || range < 0) {
      throw new origTypeError("Part light range must be a non-negative finite number");
    }
    const flashing = value.flashing === undefined ? false : value.flashing;
    if (typeof flashing !== "boolean") {
      throw new origTypeError("Part light flashing must be a boolean");
    }
    charge(color.length);
    return { color, strength, range, flashing };
  }

  /** Freezes concise methods so they have no mutable .prototype and cannot be called with new. */
  function freezeMethods(methods) {
    const keys = origOwnKeys(methods);
    for (let i = 0; i < keys.length; i++) {
      origFreeze(methods[keys[i]]);
    }
    return methods;
  }

  function createObjectHandle(objectId, objectName, objectTags, partNames, ownProperties) {
    const frozenTags = origFreeze(
      origIsArray(objectTags) ? origArraySlice.call(objectTags) : [],
    );
    const tagSet = new origSet(frozenTags);

    const methods = freezeMethods({
      on(name, handler) {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot register a listener on another object");
        }
        registerListenerFor(objectId, name, handler, true);
      },

      call(actionName, values) {
        if (typeof actionName !== "string" || actionName.length === 0) {
          throw new origTypeError("The name of an Object Action must be a non-empty string");
        }
        const valuesJson = serializeValues(values);
        if (!activeEntry || activeEntry.disabled || activeEntry.removed || activeHasEnded) return;
        host.callObjectAction(activeEntry.objectId, objectId, actionName, valuesJson);
      },

      isAvailable(actionName) {
        if (typeof actionName !== "string") {
          throw new origTypeError("The name of an Object Action must be a string");
        }
        if (actionName.length === 0) return false;
        return host.isActionAvailable(objectId, actionName);
      },

      setAvailable(actionName, yesOrNo) {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot change availability of another object");
        }
        if (typeof actionName !== "string" || actionName.length === 0) {
          throw new origTypeError("The name of an Object Action must be a non-empty string");
        }
        if (typeof yesOrNo !== "boolean") {
          throw new origTypeError("setAvailable expects a boolean");
        }
        if (activeHasEnded || activeEntry.removed) return;
        if (!host.setActionAvailable(objectId, actionName, yesOrNo)) {
          throw new origError('Unknown Object Action "' + actionName + '"');
        }
      },

      remove() {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot remove another object");
        }
        if (activeHasEnded || activeEntry.removed) return;
        activeEntry.removed = true;
        activeHasEnded = true;
        if (
          activeAction &&
          !activeAction.settled &&
          activeAction.objectId === objectId &&
          activeRoutineId === null
        ) {
          activeAction.settled = true;
        }
        activeEntry.listeners.length = 0;
        mapClear.call(activeEntry.actionHandlers);
        clearPendingWaitsFor(objectId);
        clearPendingRoutinesFor(objectId);
        host.removeObject(objectId);
      },

      playSound(asset) {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot play a sound on another object");
        }
        if (typeof asset !== "string" || asset.length === 0) {
          throw new origTypeError("playSound expects a non-empty Asset name");
        }
        if (activeHasEnded || activeEntry.removed) return;
        charge(asset.length);
        host.playSound(objectId, asset);
      },

      playAnimation(clip) {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot play an animation on another object");
        }
        if (typeof clip !== "string" || clip.length === 0) {
          throw new origTypeError("playAnimation expects a non-empty clip name");
        }
        if (activeHasEnded || activeEntry.removed) return;
        charge(clip.length);
        host.playAnimation(objectId, clip);
      },

      hasTag(tag) {
        if (typeof tag !== "string") {
          throw new origTypeError("hasTag expects a string tag");
        }
        return setHas.call(tagSet, tag);
      },

      distanceTo(other) {
        const otherId = mapGet.call(handleIds, other);
        if (otherId === undefined) {
          throw new origTypeError("distanceTo expects an object");
        }
        const from = host.getObjectPosition(objectId);
        const to = host.getObjectPosition(otherId);
        if (!from || !to) {
          throw new origTypeError("distanceTo expects an object with a position");
        }
        return origHypot(to.x - from.x, to.y - from.y, to.z - from.z);
      },
    });

    function runPartMovement(methodName, actionLabel, seconds, startFn) {
      if (!activeEntry || activeEntry.objectId !== objectId) {
        throw new origTypeError("Cannot " + actionLabel + " a Part of another object");
      }
      if (typeof seconds !== "number" || !origIsFinite(seconds) || seconds < 0) {
        throw new origTypeError(methodName + " expects a non-negative number of seconds");
      }
      if (isReplaced(activeRoutineId) || activeEntry.removed) return waitForever();
      return trackWait(objectId, startFn(activeRoutineId));
    }

    const partsObj = {};
    for (let i = 0; i < partNames.length; i++) {
      const partName = partNames[i];
      const partHandle = freezeMethods({
        moveTo(place, seconds) {
          if (!activeEntry || activeEntry.objectId !== objectId) {
            throw new origTypeError("Cannot move a Part of another object");
          }
          const target = validatePlace(place);
          return runPartMovement("moveTo", "move", seconds, (routineId) =>
            host.startPartMove(objectId, routineId, partName, target, seconds),
          );
        },

        turnTo(angle, seconds) {
          if (!activeEntry || activeEntry.objectId !== objectId) {
            throw new origTypeError("Cannot turn a Part of another object");
          }
          if (typeof angle !== "number" || !origIsFinite(angle)) {
            throw new origTypeError("turnTo expects a finite angle in degrees");
          }
          return runPartMovement("turnTo", "turn", seconds, (routineId) =>
            host.startPartTurn(objectId, routineId, partName, angle, seconds),
          );
        },
      });
      defineFrozenAccessor(partHandle, "position", () =>
        freezePosition(host.getPartPosition(objectId, partName)),
      );
      defineFrozenAccessor(partHandle, "rotation", () =>
        host.getPartRotation(objectId, partName) ?? 0,
      );
      defineFrozenAccessor(
        partHandle,
        "light",
        () => freezePartLight(host.getPartLight(objectId, partName)),
        (value) => {
          if (!activeEntry || activeEntry.objectId !== objectId) {
            throw new origTypeError("Cannot change a Part's light on another object");
          }
          const validated = validatePartLight(value);
          if (activeHasEnded || activeEntry.removed) return;
          host.setPartLight(objectId, partName, validated);
        },
      );
      partsObj[partName] = origFreeze(partHandle);
    }
    origFreeze(partsObj);

    const handle = {
      id: objectId,
      name: typeof objectName === "string" ? objectName : "",
      tags: frozenTags,
      on: methods.on,
      call: methods.call,
      isAvailable: methods.isAvailable,
      setAvailable: methods.setAvailable,
      playSound: methods.playSound,
      playAnimation: methods.playAnimation,
      remove: methods.remove,
      hasTag: methods.hasTag,
      distanceTo: methods.distanceTo,
      parts: partsObj,
    };
    defineFrozenAccessor(
      handle,
      "position",
      () => freezePosition(host.getObjectPosition(objectId)),
      undefined,
      true,
    );
    defineFrozenAccessor(
      handle,
      "rotation",
      () => host.getObjectRotation(objectId) ?? 0,
      undefined,
      true,
    );
    defineFrozenAccessor(
      handle,
      "visible",
      () => host.getObjectVisible(objectId) ?? false,
      (value) => {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot change another object's visible property");
        }
        if (typeof value !== "boolean") {
          throw new origTypeError("visible must be a boolean");
        }
        if (activeHasEnded || activeEntry.removed) return;
        host.setObjectVisible(objectId, value);
      },
      true,
    );
    defineFrozenAccessor(
      handle,
      "sound",
      () => host.getObjectSound(objectId) ?? null,
      (value) => {
        if (!activeEntry || activeEntry.objectId !== objectId) {
          throw new origTypeError("Cannot change another object's sound");
        }
        if (value !== null && (typeof value !== "string" || value.length === 0)) {
          throw new origTypeError("sound must be a non-empty Asset name or null");
        }
        if (activeHasEnded || activeEntry.removed) return;
        if (typeof value === "string") charge(value.length);
        host.setObjectSound(objectId, value);
      },
      true,
    );
    if (origIsArray(ownProperties)) {
      for (let i = 0; i < ownProperties.length; i++) {
        defineOwnPropertyOnHandle(handle, ownProperties[i]);
      }
    }
    origFreeze(handle);
    mapSet.call(handles, objectId, handle);
    mapSet.call(handleIds, handle, objectId);
    return handle;
  }

  function getHandle(objectId) {
    const existing = mapGet.call(handles, objectId);
    if (existing) return existing;
    return createObjectHandle(objectId, "", [], [], []);
  }

  const mission = freezeMethods({
    solve() {
      if (!activeEntry || activeEntry.disabled || activeEntry.removed || activeHasEnded) return;
      host.solveMission(activeEntry.objectId);
    },

    fail(reason) {
      if (typeof reason !== "string" || reason.length === 0) {
        throw new origTypeError("mission.fail expects a non-empty string reason");
      }
      if (!activeEntry || activeEntry.disabled || activeEntry.removed || activeHasEnded) return;
      charge(reason.length);
      host.failMission(activeEntry.objectId, reason);
    },
  });
  defineFrozenAccessor(mission, "time", () => host.getMissionTime());
  origFreeze(mission);

  const { find } = freezeMethods({
    find(tag) {
      if (typeof tag !== "string") {
        throw new origTypeError("find expects a string tag");
      }
      const ids = host.findObjectsByTag(tag);
      charge(ids.length);
      const results = [];
      for (let i = 0; i < ids.length; i++) {
        const handle = mapGet.call(handles, ids[i]);
        if (handle) results.push(handle);
      }
      return results;
    },
  });

  function createObjectScope(objectId) {
    const entry = {
      objectId,
      listeners: [],
      actionHandlers: new origMap(),
      currentRoutineId: null,
      disabled: false,
      removed: false,
    };
    mapSet.call(objects, objectId, entry);

    const scopeMethods = freezeMethods({
      on(name, handler) {
        registerListenerFor(objectId, name, handler, false);
      },

      send(name, values) {
        if (typeof name !== "string" || name.length === 0) {
          throw new origTypeError("The name of an Object Event must be a non-empty string");
        }
        if (setHas.call(reservedEventSet, name)) {
          throw new origError('Cannot send predefined Object Event "' + name + '"');
        }
        const valuesJson = serializeValues(values);
        if (activeHasEnded || entry.removed) return;
        host.sendObjectEvent(objectId, name, valuesJson);
      },

      action(name, handler) {
        if (typeof name !== "string" || name.length === 0) {
          throw new origTypeError("The name of an Object Action must be a non-empty string");
        }
        if (typeof handler !== "function") {
          throw new origTypeError("The handler of an Object Action must be a function");
        }
        if (entry.disabled || entry.removed || activeHasEnded) return;
        mapSet.call(entry.actionHandlers, name, handler);
      },

      refuse(reason) {
        if (typeof reason !== "string" || reason.length === 0) {
          throw new origTypeError("refuse expects a non-empty string reason");
        }
        if (
          !activeAction ||
          activeAction.settled ||
          activeAction.objectId !== objectId
        ) {
          throw new origTypeError(
            "refuse can only be called in an Object Action handler before it waits",
          );
        }
        if (activeAction.refused === null) {
          activeAction.refused = reason;
        }
        throw refusalSentinel;
      },

      wait(seconds) {
        if (typeof seconds !== "number" || !origIsFinite(seconds)) {
          throw new origTypeError("wait expects a finite number of seconds");
        }
        if (isReplaced(activeRoutineId) || entry.removed) return waitForever();
        const waitId = host.startWait(objectId, activeRoutineId, seconds);
        return trackWait(objectId, waitId);
      },

      behave(routine) {
        if (typeof routine !== "function") {
          throw new origTypeError("behave expects a function");
        }
        if (activeHasEnded || entry.removed) return;
        const routineId = host.beginRoutine(objectId);
        entry.currentRoutineId = routineId;
        pendingRoutines.push({ objectId, routineId, routine });
      },

      log() {
        if (activeHasEnded || entry.removed) return;
        let text = "";
        for (let i = 0; i < arguments.length; i++) {
          if (i > 0) text += " ";
          text += formatValue(arguments[i]);
        }
        const stack = new origError().stack || "";
        charge(text.length);
        host.log(objectId, text, stack);
      },
    });

    return {
      self: getHandle(objectId),
      on: scopeMethods.on,
      send: scopeMethods.send,
      action: scopeMethods.action,
      refuse: scopeMethods.refuse,
      wait: scopeMethods.wait,
      behave: scopeMethods.behave,
      log: scopeMethods.log,
    };
  }

  // A promise that fails without anyone handling it is reported by the host after the turn.
  function invokeSafely(objectId, fn, arg) {
    try {
      fn(arg);
    } catch (err) {
      reportGuestError(objectId, err);
    }
  }

  function enterObject(objectId, routineId) {
    activeEntry = mapGet.call(objects, objectId) ?? null;
    enterRoutine(routineId);
  }

  function failActionCall(callState, targetId, err) {
    if (!callState.settled) {
      callState.settled = true;
      if (err !== refusalSentinel) {
        callState.failed = reportGuestError(targetId, err);
      }
    } else if (err !== refusalSentinel) {
      reportGuestError(targetId, err);
    }
  }

  return origFreeze({
    registerObject(objectId, objectName, objectTags, partNames, ownProperties) {
      setAdd.call(missionObjectIds, objectId);
      createObjectHandle(objectId, objectName, objectTags, partNames, ownProperties);
    },

    initializeObject(objectId, compiledFn) {
      const scope = createObjectScope(objectId);
      enterObject(objectId, null);
      try {
        compiledFn(
          scope.self,
          scope.on,
          scope.send,
          scope.action,
          scope.refuse,
          scope.wait,
          scope.behave,
          scope.log,
          find,
          mission,
          MISSION_STARTED,
          ACTION_PERFORMED,
          ACTION_REFUSED,
        );
      } catch (err) {
        reportGuestError(objectId, err);
      }
    },

    startActionCall(targetId, actionName, callerId, values) {
      if (setHas.call(disabledObjectSet, targetId)) {
        activeAction = {
          objectId: targetId,
          settled: true,
          refused: "Object Code is switched off",
          failed: null,
        };
        return;
      }
      const entry = mapGet.call(objects, targetId);
      const handler =
        entry && !entry.disabled && !entry.removed
          ? mapGet.call(entry.actionHandlers, actionName)
          : undefined;
      if (!handler) {
        activeAction = {
          objectId: targetId,
          settled: true,
          refused: null,
          failed: null,
        };
        return;
      }

      const callState = {
        objectId: targetId,
        settled: false,
        refused: null,
        failed: null,
      };
      activeAction = callState;
      enterObject(targetId, null);

      const actionArg = buildFrozenPayload(values, {
        caller: getHandle(callerId),
      });
      let returned;
      try {
        returned = handler(actionArg);
      } catch (err) {
        failActionCall(callState, targetId, err);
        return;
      }

      if (callState.refused !== null) {
        callState.settled = true;
      }

      if (
        returned !== null &&
        (typeof returned === "object" || typeof returned === "function")
      ) {
        let thenFn;
        try {
          thenFn = returned.then;
        } catch (err) {
          failActionCall(callState, targetId, err);
          return;
        }
        if (typeof thenFn === "function") {
          const onFulfilled = () => {
            if (!callState.settled) callState.settled = true;
          };
          const onRejected = (err) => {
            failActionCall(callState, targetId, err);
          };
          try {
            withOwnRead(thenFn, returned, [onFulfilled, onRejected]);
          } catch (err) {
            failActionCall(callState, targetId, err);
          }
          return;
        }
      }

      callState.settled = true;
    },

    finishActionCall() {
      const callState = activeAction;
      activeAction = null;
      if (!callState) return { status: "performed", reason: "" };
      callState.settled = true;
      if (callState.refused !== null) {
        return { status: "refused", reason: callState.refused };
      }
      if (callState.failed !== null) {
        return { status: "refused", reason: callState.failed };
      }
      return { status: "performed", reason: "" };
    },

    dispatchObjectEvent(objectId, name, senderId, values) {
      const entry = mapGet.call(objects, objectId);
      if (!entry || entry.disabled || entry.removed) return;
      const snapshot = origArraySlice.call(entry.listeners);
      const senderHandle = senderId === null ? null : getHandle(senderId);
      const extra = { sender: senderHandle };
      if (name === ACTION_PERFORMED || name === ACTION_REFUSED) {
        extra.caller =
          typeof values.caller === "string" ? getHandle(values.caller) : null;
      }
      const objectEvent = buildFrozenPayload(values, extra);
      for (let i = 0; i < snapshot.length; i++) {
        if (entry.disabled || entry.removed) break;
        const listener = snapshot[i];
        if (listener.name !== name) continue;
        if (listener.selfOnly && senderId !== objectId) continue;
        enterObject(objectId, null);
        invokeSafely(objectId, listener.handler, objectEvent);
      }
    },

    reportRejection(objectId, reason) {
      if (reason === refusalSentinel) return;
      reportGuestError(objectId, reason);
    },

    resolveWait(waitId, objectId, routineId, value) {
      const record = mapGet.call(pendingWaits, waitId);
      if (!record) return;
      mapDelete.call(pendingWaits, waitId);
      const entry = mapGet.call(objects, objectId);
      if (!entry || entry.disabled || entry.removed) return;
      if (routineId !== null && entry.currentRoutineId !== routineId) return;
      enterObject(objectId, routineId);
      record.resolve(value);
    },

    clearActiveContext() {
      activeEntry = null;
      enterRoutine(null);
    },

    takeNextPendingRoutine() {
      while (pendingRoutines.length > 0) {
        const next = pendingRoutines.shift();
        const entry = mapGet.call(objects, next.objectId);
        if (!entry || entry.disabled || entry.removed) continue;
        if (entry.currentRoutineId !== next.routineId) continue;
        return next;
      }
      return null;
    },

    runPendingRoutine(next) {
      enterObject(next.objectId, next.routineId);
      invokeSafely(next.objectId, next.routine, undefined);
    },

    cancelWaits(waitIds) {
      for (let i = 0; i < waitIds.length; i++) {
        mapDelete.call(pendingWaits, waitIds[i]);
      }
    },

    disableObject(objectId) {
      setAdd.call(disabledObjectSet, objectId);
      if (activeEntry && activeEntry.objectId === objectId) {
        activeEntry = null;
        enterRoutine(null);
      }
      const entry = mapGet.call(objects, objectId);
      if (entry) {
        entry.disabled = true;
        entry.listeners.length = 0;
        mapClear.call(entry.actionHandlers);
        mapDelete.call(objects, objectId);
      }
      clearPendingWaitsFor(objectId);
      clearPendingRoutinesFor(objectId);
    },
  });
})
`;
