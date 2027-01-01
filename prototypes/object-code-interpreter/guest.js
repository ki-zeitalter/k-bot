// PROTOTYPE. Runs inside QuickJS: a tiny version of the interface for Object Code, then freezes everything.
(function () {
  "use strict";
  const host = globalThis.host;
  delete globalThis.host;
  delete globalThis.Date;
  delete globalThis.performance;
  const definitions = {};
  const instances = {};
  const waits = {};
  let nextWait = 1;
  let current = null; // id of the object whose code is running

  Math.random = () => Number(host("random", ""));
  const report = (error) => host("error", `${current}|${error?.name}: ${error?.message}`);

  const game = {
    define: (name, factory) => void (definitions[name] = factory),
    create(name, id) {
      current = id;
      const handlers = {};
      instances[id] = handlers;
      const api = Object.freeze({
        id,
        on: (event, handler) => void (handlers[event] = handler),
        log: (text) => void host("log", `${id}|${text}`),
        wait: (steps) => {
          const wait = nextWait++;
          const owner = current;
          host("wait", `${wait}|${owner}|${steps}`);
          return new Promise((resolve) => (waits[wait] = { owner, resolve }));
        },
      });
      try {
        definitions[name](api);
      } catch (error) {
        report(error);
      }
    },
    deliver(id, event) {
      current = id;
      const handler = instances[id]?.[event];
      if (handler) (async () => handler())().catch(report);
    },
    resume(wait) {
      const waiting = waits[wait];
      if (!waiting) return;
      delete waits[wait];
      current = waiting.owner;
      waiting.resolve();
    },
    switchOff(id) {
      delete instances[id];
      for (const wait in waits) if (waits[wait].owner === id) delete waits[wait];
    },
  };
  Object.defineProperty(globalThis, "__game", { value: game });

  // Way out to try: a built-in that works through a long list or text first "pays" with empty
  // rounds, because one call of it counts no more than one round of a loop.
  if (globalThis.charge) {
    const length = (v) => (typeof v === "string" || Array.isArray(v) || ArrayBuffer.isView(v) ? v.length : 0);
    const pay = (rounds) => {
      for (let i = rounds; i > 0; i--);
    };
    const charge = (owner, names, factor) => {
      for (const name of names) {
        const original = owner[name];
        if (typeof original !== "function") continue;
        const { [name]: wrapped } = {
          [name](...args) {
            let n = length(this);
            for (let i = 0; i < args.length; i++) n += length(args[i]); // no for…of: that would pay again
            if (name === "repeat" || name === "padStart" || name === "padEnd") n += n * (Number(args[0]) || 0);
            if (n > 64) pay(n * factor);
            return Reflect.apply(original, this, args);
          },
        };
        Object.defineProperty(owner, name, { value: wrapped, writable: true, configurable: true });
      }
    };
    charge(Array.prototype, ["sort", "toSorted"], 8);
    charge(Array.prototype, ["slice", "concat", "fill", "join", "reverse", "toReversed", "indexOf", "lastIndexOf", "includes", "splice", "toSpliced", "with", "flat", "shift", "unshift", "copyWithin"], 1);
    charge(String.prototype, ["split", "replaceAll", "replace", "repeat", "padStart", "padEnd", "toUpperCase", "toLowerCase", "indexOf", "lastIndexOf", "includes", "normalize", "slice", "substring", "trim"], 1);
    const typed = Object.getPrototypeOf(Int8Array);
    charge(typed.prototype, ["sort", "toSorted"], 8);
    charge(typed.prototype, ["slice", "fill", "join", "reverse", "toReversed", "indexOf", "lastIndexOf", "includes", "set", "with", "copyWithin"], 1);
    charge(Array, ["from"], 1);
    // Spread and for…of ask the list for its iterator, so the list pays there
    charge(Array.prototype, ["values"], 1);
    Object.defineProperty(Array.prototype, Symbol.iterator, { value: Array.prototype.values, writable: true, configurable: true });
    // Pay afterwards for the list that comes out
    for (const name of ["keys", "values", "entries", "getOwnPropertyNames"]) {
      const original = Object[name];
      Object[name] = (thing) => {
        const list = original(thing);
        pay(list.length);
        return list;
      };
    }
    // JSON: pay for the text, before reading it or after writing it
    const { parse, stringify } = JSON;
    JSON.parse = (text, reviver) => (pay(length(text)), parse(text, reviver));
    JSON.stringify = (...args) => {
      const text = stringify(...args);
      pay(length(text));
      return text;
    };
  }
  delete globalThis.charge;

  // A frozen prototype also forbids `error.name = …` or `own.toString = …`. So these become
  // accessors that put the value on the own object instead, as SES does.
  const allowOwn = (proto, keys) => {
    for (const key of keys) {
      const d = Object.getOwnPropertyDescriptor(proto, key);
      if (!d || !("value" in d) || !d.configurable) continue;
      const { value } = d;
      Object.defineProperty(proto, key, {
        get: () => value,
        set(own) {
          if (this === proto) throw new TypeError(`${String(key)} is read-only`);
          Object.defineProperty(this, key, { value: own, writable: true, enumerable: true, configurable: true });
        },
        enumerable: d.enumerable,
        configurable: false,
      });
    }
  };
  if (!globalThis.plainFreeze) {
    allowOwn(Object.prototype, Reflect.ownKeys(Object.prototype));
    allowOwn(Array.prototype, ["toString", "constructor"]);
    allowOwn(Function.prototype, ["toString", "constructor"]);
    for (const E of [Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError, AggregateError])
      allowOwn(E.prototype, Reflect.ownKeys(E.prototype));
  }
  delete globalThis.plainFreeze;

  // Everything reachable from the global object, plus what only syntax reaches
  const seen = new Set();
  const todo = [
    globalThis,
    Object.getPrototypeOf(function* () {}),
    Object.getPrototypeOf(async function () {}),
    Object.getPrototypeOf(async function* () {}),
    Object.getPrototypeOf([][Symbol.iterator]()),
    Object.getPrototypeOf(""[Symbol.iterator]()),
    Object.getPrototypeOf(new Map()[Symbol.iterator]()),
    Object.getPrototypeOf(new Set()[Symbol.iterator]()),
    Object.getPrototypeOf(/a/[Symbol.matchAll]("")),
    Object.getPrototypeOf(Object.getPrototypeOf(Int8Array)),
  ];
  while (todo.length) {
    const value = todo.pop();
    if (value === null || (typeof value !== "object" && typeof value !== "function")) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    todo.push(Object.getPrototypeOf(value));
    for (const key of Reflect.ownKeys(value)) {
      const d = Object.getOwnPropertyDescriptor(value, key);
      if ("value" in d) todo.push(d.value);
      else todo.push(d.get, d.set);
    }
    Object.freeze(value);
  }
  return seen.size;
})();
