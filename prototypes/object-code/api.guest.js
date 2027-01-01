// PROTOTYPE. Runs inside QuickJS: turns the single host function into the API that authors see.
(function () {
  const host = globalThis.host;
  delete globalThis.host;
  delete globalThis.Date;
  delete globalThis.performance;
  const ask = (op, ...args) => {
    const answer = host(op, JSON.stringify(args));
    return answer === undefined ? undefined : JSON.parse(answer);
  };

  const factories = {};
  const instances = {};
  const waits = {};
  let nextWait = 1;
  let starts = []; // routines to start, each in a turn of its own
  let flow = null; // what is running right now: { id, dead }

  class Refusal extends Error {}

  function encode(value) {
    if (value && value.$id) return { $ref: value.$id };
    if (Array.isArray(value)) return value.map(encode);
    return value;
  }

  function makeInstance(id) {
    const wrappers = {};
    const instance = { id, handlers: [], actions: {}, routine: null };
    const ref = (other) => (wrappers[other] ??= wrap(other));
    const decode = (value) => {
      if (value && value.$ref) return ref(value.$ref);
      if (Array.isArray(value)) return value.map(decode);
      return value;
    };
    const decodeAll = (values) =>
      Object.fromEntries(Object.entries(values).map(([k, v]) => [k, decode(v)]));

    // A promise that the game settles in a later Simulation Step
    function pending(op, ...args) {
      if (flow.dead) return new Promise(() => {});
      const wait = nextWait++;
      const owner = flow;
      const promise = new Promise((resolve) => (waits[wait] = { resolve, flow: owner }));
      ask(op, id, wait, ...args);
      return promise;
    }

    function wrapPart(owner, name) {
      if (!ask("hasPart", owner, name))
        throw new TypeError(`"${ask("name", owner)}" has no Part "${name}"`);
      const own = owner === id;
      const onlyOwn = () => {
        if (!own) throw new TypeError("Only an object itself can move its Parts");
      };
      return {
        moveTo: (place, seconds = 0) => (onlyOwn(), pending("move", name, place, seconds)),
        turnTo: (angle, seconds = 0) => (onlyOwn(), pending("turn", name, angle, seconds)),
        get light() {
          return ask("light", owner, name);
        },
        set light(value) {
          onlyOwn();
          ask("setLight", id, name, value);
        },
      };
    }

    function wrap(other) {
      const own = other === id;
      const common = {
        $id: other,
        id: other,
        call: (action, values = {}) => ask("call", id, other, action, encodeAll(values)),
        carries: (thing) => ask("carries", other, thing?.$id ?? null),
        distanceTo: (thing) => ask("distance", other, thing.$id),
        hasTag: (tag) => ask("tags", other).includes(tag),
        isAvailable: (action) => ask("isAvailable", other, action),
        parts: new Proxy({}, { get: (_, name) => wrapPart(other, name) }),
      };
      const onlyMine = {
        on: (name, handler) => listen(name, handler, true),
        setAvailable: (action, available) => ask("setAvailable", id, action, available),
        walkTo: (place) => pending("walk", encode(place)),
        stop: () => ask("stop", id),
        playSound: (sound) => ask("once", id, "sound", sound),
        playAnimation: (clip) => ask("once", id, "animation", clip),
        startTimer: (name, seconds) => ask("timer", id, name, seconds),
        stopTimer: (name) => ask("stopTimer", id, name),
        remove: () => ask("remove", id),
      };
      return new Proxy(Object.freeze(own ? { ...common, ...onlyMine } : common), {
        get(target, key) {
          if (key in target) return target[key];
          if (typeof key === "symbol" || key === "then") return undefined;
          if (key in onlyMine) throw new TypeError(`Only an object itself can use ${key}()`);
          const answer = ask("get", other, key);
          if (!answer) throw new TypeError(`"${ask("name", other)}" has no Property "${key}"`);
          return decode(answer.value);
        },
        set(_, key, value) {
          if (!own)
            throw new TypeError(
              `"${key}" belongs to "${ask("name", other)}": ask it through an action instead`,
            );
          const problem = ask("set", id, key, encode(value) ?? null);
          if (problem) throw new TypeError(problem);
          return true;
        },
      });
    }

    const encodeAll = (values) =>
      Object.fromEntries(Object.entries(values).map(([k, v]) => [k, encode(v)]));

    function listen(name, handler, ownOnly) {
      if (typeof name !== "string") throw new TypeError("on() needs the name of an event");
      if (typeof handler !== "function") throw new TypeError("on() needs a function");
      instance.handlers.push({ name, handler, ownOnly });
      ask("listen", id, name, ownOnly);
    }

    instance.decodeAll = decodeAll;
    instance.ref = ref;
    instance.api = {
      self: ref(id),
      on: (name, handler) => listen(name, handler, false),
      action(name, handler) {
        if (!ask("hasAction", id, name)) throw new TypeError(`No action "${name}" is declared`);
        instance.actions[name] = handler;
      },
      send: (name, values = {}) => {
        const problem = ask("send", id, name, encodeAll(values));
        if (problem) throw new TypeError(problem);
      },
      refuse: (reason) => {
        throw new Refusal(reason);
      },
      wait: (seconds) => pending("wait", seconds),
      behave(routine) {
        if (flow.dead) return;
        stopRoutine(instance);
        const next = { id, dead: false };
        instance.routine = next;
        starts.push({ flow: next, routine });
      },
      find: (tag) => ask("find", tag).map(ref),
      log: (...values) => ask("log", id, values.map((v) => (v?.$id ? v.name : String(v))).join(" ")),
    };
    return instance;
  }

  function stopRoutine(instance) {
    if (!instance.routine) return;
    instance.routine.dead = true;
    const dropped = Object.keys(waits).filter((w) => waits[w].flow.dead);
    for (const w of dropped) delete waits[w];
    ask("dropWaits", dropped.map(Number));
    instance.routine = null;
  }

  function run(task) {
    (async () => task())().catch((error) => {
      if (error instanceof Refusal) ask("refused", error.message);
      else ask("error", flow.id, `${error?.name ?? "Error"}: ${error?.message ?? error}`, error?.stack ?? "");
    });
  }

  const names = ["self", "on", "action", "send", "refuse", "wait", "behave", "find", "log"];
  Object.defineProperty(globalThis, "__game", {
    value: Object.freeze({
      parameters: names.join(", "),
      define: (definition, factory) => void (factories[definition] = factory),
      create(definition, id) {
        const instance = (instances[id] = makeInstance(id));
        flow = { id, dead: false };
        run(() => factories[definition](...names.map((name) => instance.api[name])));
      },
      count: (id, name, own) =>
        instances[id].handlers.filter((h) => h.name === name && (own || !h.ownOnly)).length,
      deliver(id, index, name, own, sender, json) {
        const instance = instances[id];
        const { handler } = instance.handlers.filter(
          (h) => h.name === name && (own || !h.ownOnly),
        )[index];
        flow = { id, dead: false };
        const event = { name, sender: instance.ref(sender), ...instance.decodeAll(JSON.parse(json)) };
        run(() => handler(event));
      },
      act(id, name, caller, json) {
        const instance = instances[id];
        const handler = instance.actions[name];
        if (!handler) return;
        flow = { id, dead: false };
        const call = { caller: instance.ref(caller), ...instance.decodeAll(JSON.parse(json)) };
        run(() => handler(call));
      },
      resume(wait, json) {
        const waiting = waits[wait];
        if (!waiting) return;
        delete waits[wait];
        flow = waiting.flow;
        waiting.resolve(JSON.parse(json));
      },
      // Starts the next routine; returns its object, or "" if there is none
      startNext() {
        const next = starts.shift();
        if (!next) return "";
        if (next.flow.dead) return next.flow.id;
        flow = next.flow;
        run(next.routine);
        return next.flow.id;
      },
      switchOff(id) {
        for (const w of Object.keys(waits)) if (waits[w].flow.id === id) delete waits[w];
        starts = starts.filter((s) => s.flow.id !== id);
      },
    }),
  });
  Object.assign(globalThis, ask("constants"));
})();
