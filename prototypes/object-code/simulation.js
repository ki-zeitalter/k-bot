// PROTOTYPE. The rules of the game and the runner for Object Code. No page, no drawing.
import { QuickJS } from "quickjs-wasi";

export const STEP = 1 / 60;
const LIMIT_PER_STEP = 100;
const INTERRUPT_CHECKS = 200; // counted, not timed, so that results repeat

export const EVENTS = {
  MISSION_STARTED: "mission started",
  ACTION_PERFORMED: "action performed",
  ACTION_REFUSED: "action refused",
  PICKED_UP: "picked up",
  PUT_DOWN: "put down",
  ANDROID_NOTICED: "android noticed",
  ANDROID_LOST: "android lost",
  // Only an object itself hears these; needed for writing code without waiting
  MOVE_FINISHED: "move finished",
  TIMER_ENDED: "timer ended",
  ARRIVED: "arrived",
};
const predefined = new Set(Object.values(EVENTS));
const clone = (value) => JSON.parse(JSON.stringify(value));
const rad = (deg) => (deg * Math.PI) / 180;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class Simulation {
  static async create(mission, options) {
    const sim = new Simulation(mission, options);
    sim.state = sim.#startState();
    await sim.#startCode();
    for (const id of Object.keys(sim.state.objects)) sim.#createCode(id);
    sim.#queueEvent("game", EVENTS.MISSION_STARTED, {});
    return sim;
  }

  // style "waiting": a copy of the interpreter's memory, with the old code inside.
  // style "events": plain data only, the current code starts afresh.
  static async load(save, mission, options) {
    const sim = new Simulation(mission, options);
    sim.state = clone(save.state);
    if (save.memory) {
      sim.vm = await QuickJS.restore(QuickJS.deserializeSnapshot(save.memory), sim.#vmOptions());
      sim.vm.registerHostCallback("host", sim.#hostCallback());
    } else {
      for (const o of Object.values(sim.state.objects)) o.listens = [];
      for (const task of sim.state.tasks) task.wait = 0;
      sim.state.queue = sim.state.queue.filter((item) => item.type !== "resume");
      await sim.#startCode();
      for (const id of Object.keys(sim.state.objects)) sim.#createCode(id);
    }
    return sim;
  }

  constructor(mission, { wasm, onLog }) {
    this.mission = mission;
    this.wasm = wasm;
    this.onLog = onLog;
    this.onceEffects = [];
  }

  save(withMemory) {
    return { state: clone(this.state), memory: withMemory ? this.vm.snapshotBytes() : null };
  }

  dispose() {
    this.vm.dispose();
  }

  #startState() {
    const objects = {};
    for (const instance of this.mission.objects) {
      const definition = this.mission.definitions[instance.definition];
      const properties = clone(definition.properties ?? {});
      for (const key in properties) properties[key] = properties[key].default ?? null;
      objects[instance.id] = {
        id: instance.id,
        definition: instance.definition,
        name: instance.name,
        tags: instance.tags ?? [],
        x: instance.x,
        y: instance.y,
        rotation: instance.rotation ?? 0,
        visible: true,
        properties: { ...properties, ...clone(instance.properties ?? {}) },
        parts: clone(definition.parts ?? {}),
        actions: clone(definition.actions ?? {}),
        listens: [],
        sound: null,
        holder: null,
        seesAndroid: false,
        off: null,
        errors: 0,
      };
    }
    return { step: 0, objects, queue: [], tasks: [], intent: null };
  }

  // ---- Object Code ----

  #vmOptions() {
    return {
      wasm: this.wasm,
      memoryLimit: 32 * 1024 * 1024,
      interruptHandler: () => {
        if (++this.checks < INTERRUPT_CHECKS) return false;
        this.interrupted = true;
        return true;
      },
      wasi: (memory) => ({
        random_get(ptr, length) {
          new Uint8Array(memory.buffer, ptr, length).fill(0x42);
          return 0;
        },
      }),
    };
  }

  #hostCallback() {
    const sim = this;
    return function (op, json) {
      const answer = sim.#ops[op.toString()](...JSON.parse(json.toString()));
      return answer === undefined ? sim.vm.undefined : sim.vm.newString(JSON.stringify(answer));
    };
  }

  async #startCode() {
    this.checks = 0;
    this.vm = await QuickJS.create(this.#vmOptions());
    const host = this.vm.newFunction("host", this.#hostCallback());
    this.vm.setProp(this.vm.global, "host", host);
    host.dispose();
    this.vm.evalCode(this.mission.api, "api").dispose();
    this.broken = {};
    for (const [name, definition] of Object.entries(this.mission.definitions)) {
      if (!definition.code) continue;
      try {
        // The code starts on line 1, so error positions need no correction
        this.vm
          .evalCode(
            `__game.define(${JSON.stringify(name)}, function (${this.#parameters()}) { "use strict"; ${definition.code}\n})`,
            `${name}.js`,
          )
          .dispose();
      } catch (error) {
        this.broken[name] = true;
        const line = /\.js:(\d+)/.exec(error.stack ?? "")?.[1];
        this.#log("error", `${name}: ${error.message}. None of its code runs.`, {
          definition: name,
          line: line && Number(line),
        });
      }
    }
  }

  #parameters() {
    return this.vm.evalCode("__game.parameters").consume((h) => h.toString());
  }

  #hasCode(id) {
    const o = this.state.objects[id];
    const { code } = this.mission.definitions[o.definition];
    return Boolean(code) && !this.broken?.[o.definition] && !o.off;
  }

  #createCode(id) {
    if (this.#hasCode(id)) this.#enter(id, "create", this.state.objects[id].definition, id);
  }

  // One turn of Object Code: run it, then everything that follows from it without waiting
  #enter(id, fn, ...args) {
    this.#turn(id, fn, args);
    for (let i = 0; i < LIMIT_PER_STEP; i++) {
      if (!this.#turn(id, "startNext", [])) break;
    }
  }

  #turn(id, fn, args) {
    this.checks = 0;
    this.interrupted = false;
    this.stack = "";
    let answer;
    try {
      answer = this.#guest(fn, args);
    } catch (error) {
      this.#caught(id, error);
    }
    this.#drain(id);
    return answer;
  }

  #caught(id, error) {
    if (this.interrupted) this.stack ||= error.stack ?? "";
    else this.#ops.error(id, error.message, error.stack ?? "");
  }

  #drain(id) {
    try {
      this.vm.executePendingJobs();
    } catch (error) {
      this.#caught(id, error);
    }
    if (!this.interrupted) return;
    this.interrupted = false;
    this.checks = 0;
    const o = this.state.objects[id];
    if (!o) return;
    o.off = "ran too long";
    this.state.tasks = this.state.tasks.filter((t) => t.id !== id);
    this.#guest("switchOff", [id]);
    const line = new RegExp(`${o.definition}\\.js:(\\d+)`).exec(this.stack)?.[1];
    this.#log("error", `${o.name}: its code ran too long without a pause${line ? ` (line ${line})` : ""}, so it is switched off.`, {
      definition: o.definition,
      line: line && Number(line),
    });
  }

  #guest(fn, args) {
    return this.vm
      .evalCode(`__game.${fn}(${args.map((a) => JSON.stringify(a)).join(",")})`, "game")
      .consume((h) => this.vm.dump(h));
  }

  // ---- What Object Code can ask for ----

  #ops = {
    constants: () => EVENTS,
    name: (id) => this.state.objects[id]?.name ?? "a removed object",
    tags: (id) => this.state.objects[id]?.tags ?? [],
    find: (tag) =>
      Object.values(this.state.objects)
        .filter((o) => o.tags.includes(tag))
        .map((o) => o.id),
    log: (id, text) => void this.#log("code", `${this.state.objects[id].name}: ${text}`),
    get: (id, key) => {
      const o = this.state.objects[id];
      if (!o) return key === "name" ? { value: "a removed object" } : null;
      if (key in o.properties) return { value: o.properties[key] };
      if (["name", "tags", "rotation", "visible", "sound", "seesAndroid"].includes(key))
        return { value: o[key] };
      if (key === "position") return { value: { x: o.x, y: o.y } };
      return null;
    },
    set: (id, key, value) => {
      const o = this.state.objects[id];
      if (key in o.properties) o.properties[key] = value;
      else if (["visible", "sound"].includes(key)) o[key] = value;
      else if (["name", "tags", "position", "rotation", "seesAndroid", "id"].includes(key))
        return `"${key}" can only be read`;
      else return `"${o.name}" has no Property "${key}"`;
    },
    hasPart: (id, part) => Boolean(this.state.objects[id]?.parts[part]),
    hasAction: (id, action) => Boolean(this.state.objects[id].actions[action]),
    light: (id, part) => this.state.objects[id].parts[part].light ?? null,
    setLight: (id, part, light) => void (this.state.objects[id].parts[part].light = light),
    carries: (id, thing) => Boolean(thing) && this.state.objects[thing]?.holder === id,
    distance: (a, b) => distance(this.#place(a), this.#place(b)),
    isAvailable: (id, action) => this.state.objects[id]?.actions[action]?.available !== false,
    setAvailable: (id, action, available) => {
      this.state.objects[id].actions[action].available = available;
    },
    listen: (id, name, ownOnly) => void this.state.objects[id].listens.push({ name, ownOnly }),
    send: (id, name, values) => {
      if (predefined.has(name)) return `Only the game can send "${name}"`;
      if (this.#withinLimit(id)) this.#queueEvent(id, name, values);
    },
    call: (caller, id, action, values) => {
      if (this.#withinLimit(caller))
        this.state.queue.push({ type: "call", caller, id, action, values });
    },
    refused: (reason) => {
      if (!this.acting) this.#log("error", `Too late to refuse ("${reason}"): refuse before waiting, and only in an action`);
      this.refusal = reason;
    },
    error: (id, message, stack) => {
      const o = this.state.objects[id];
      o.errors++;
      this.failed = true;
      const line = new RegExp(`${o.definition}\\.js:(\\d+)`).exec(stack)?.[1];
      this.#log("error", `${o.name}: ${message}${line ? ` (line ${line})` : ""}`, {
        definition: o.definition,
        line: line && Number(line),
      });
    },
    wait: (id, wait, seconds) => this.#task({ kind: "wait", id, wait, left: seconds }),
    timer: (id, name, seconds) => {
      this.#ops.stopTimer(id, name);
      this.#task({ kind: "timer", id, name, left: seconds });
    },
    stopTimer: (id, name) => {
      this.state.tasks = this.state.tasks.filter(
        (t) => !(t.kind === "timer" && t.id === id && t.name === name),
      );
    },
    move: (id, wait, part, to, seconds) => {
      this.#replace((t) => t.kind === "move" && t.id === id && t.part === part);
      const p = this.state.objects[id].parts[part];
      const goal = { x: to.x ?? p.x ?? 0, y: to.y ?? p.y ?? 0 };
      this.#task({ kind: "move", id, wait, part, to: goal, left: seconds });
    },
    turn: (id, wait, part, angle, seconds) => {
      this.#replace((t) => t.kind === "turn" && t.id === id && t.part === part);
      this.#task({ kind: "turn", id, wait, part, angle, left: seconds });
    },
    walk: (id, wait, place) => {
      this.#replace((t) => t.kind === "walk" && t.id === id);
      const target = place.$ref ? this.#place(place.$ref) : place;
      const path = this.#route(this.state.objects[id], target);
      this.#task({ kind: "walk", id, wait, path, speed: this.state.objects[id].properties.speed ?? 1.5 });
    },
    stop: (id) => this.#replace((t) => t.kind === "walk" && t.id === id),
    once: (id, kind, what) => {
      const o = this.state.objects[id];
      this.onceEffects.push({ id, kind, what, step: this.state.step });
      this.#log("effect", `${o.name} plays the ${kind} "${what}"`);
    },
    dropWaits: (waits) => {
      this.state.tasks = this.state.tasks.filter((t) => !waits.includes(t.wait));
    },
    remove: (id) => {
      this.state.tasks = this.state.tasks.filter((t) => t.id !== id);
      delete this.state.objects[id];
    },
  };

  #task(task) {
    this.state.tasks.push(task);
  }

  // A new movement replaces the old one; whoever waited for the old one learns false
  #replace(matches) {
    for (const t of this.state.tasks.filter(matches))
      if (t.wait) this.state.queue.push({ type: "resume", id: t.id, wait: t.wait, value: false });
    this.state.tasks = this.state.tasks.filter((t) => !matches(t));
  }

  #withinLimit(id) {
    this.sent ??= {};
    this.sent[id] = (this.sent[id] ?? 0) + 1;
    if (this.sent[id] === LIMIT_PER_STEP + 1)
      this.#log("error", `${this.#ops.name(id)}: more than ${LIMIT_PER_STEP} events and calls in one step, rest dropped`);
    return this.sent[id] <= LIMIT_PER_STEP;
  }

  #queueEvent(sender, name, values) {
    this.state.queue.push({ type: "event", sender, name, values });
  }

  #log(kind, text, extra = {}) {
    this.onLog({ time: (this.state?.step ?? 0) * STEP, kind, text, ...extra });
  }

  // ---- One Simulation Step ----

  step() {
    this.state.step++;
    this.sent = {};
    const queue = this.state.queue;
    this.state.queue = [];
    for (const item of queue) this.#handle(item);
    this.#runTasks();
    this.#runIntent();
    this.#look();
  }

  #handle(item) {
    if (item.type === "resume") {
      if (this.#hasCodeNow(item.id)) this.#enter(item.id, "resume", item.wait, JSON.stringify(item.value));
      return;
    }
    if (item.type === "own") {
      this.#deliver(item.id, item.id, item.name, item.values);
      return;
    }
    if (item.type === "event") {
      const receivers = Object.keys(this.state.objects).filter((id) =>
        this.#listens(id, item.sender, item.name),
      );
      this.#log("event", `"${item.name}" from ${item.sender === "game" ? "the game" : this.#ops.name(item.sender)}${describe(item.values, this.#ops.name)}`, {
        receivers: receivers.map((id) => this.#ops.name(id)),
      });
      for (const id of receivers) this.#deliver(id, item.sender, item.name, item.values);
      return;
    }
    this.#act(item);
  }

  #hasCodeNow(id) {
    return this.state.objects[id] && this.#hasCode(id);
  }

  #listens(id, sender, name) {
    return (
      this.#hasCodeNow(id) &&
      this.state.objects[id].listens.some((l) => l.name === name && (!l.ownOnly || sender === id))
    );
  }

  #deliver(id, sender, name, values) {
    if (!this.#listens(id, sender, name)) return;
    const count = this.#guest("count", [id, name, sender === id]);
    for (let i = 0; i < count && this.#hasCodeNow(id); i++)
      this.#enter(id, "deliver", id, i, name, sender === id, sender, JSON.stringify(values));
  }

  #act({ caller, id, action, values }) {
    const o = this.state.objects[id];
    if (!o) return;
    const about = { caller: { $ref: caller }, action };
    const refuse = (reason) => this.#queueEvent(id, EVENTS.ACTION_REFUSED, { ...about, reason });
    this.#log("call", `${this.#ops.name(caller)} asks ${o.name} to "${action}"`);
    if (!o.actions[action]) return refuse("there is no such action");
    if (o.actions[action].available === false) return refuse("not available");
    if (o.off) return refuse("switched off");
    this.refusal = null;
    this.failed = false;
    this.acting = true;
    if (this.#hasCode(id)) this.#enter(id, "act", id, action, caller, JSON.stringify(values));
    this.acting = false;
    if (this.refusal !== null) return refuse(this.refusal);
    if (this.failed || o.off) return refuse("its code failed");
    this.#queueEvent(id, EVENTS.ACTION_PERFORMED, { ...about, ...values });
  }

  #runTasks() {
    const done = [];
    for (const task of [...this.state.tasks]) {
      const o = this.state.objects[task.id];
      if (!o) continue;
      if (task.kind === "walk") {
        const result = this.#walk(o, task);
        if (result !== undefined) done.push([task, result, EVENTS.ARRIVED, { arrived: result }]);
        continue;
      }
      const part = o.parts[task.part];
      const share = task.left <= STEP ? 1 : STEP / task.left;
      if (task.kind === "move") {
        const before = { x: part.x ?? 0, y: part.y ?? 0 };
        part.x = before.x + (task.to.x - before.x) * share;
        part.y = before.y + (task.to.y - before.y) * share;
        if (this.#characters().some((c) => this.#boxes(true).some((b) => b.owner === o.id && touches(b, c, 0.28)))) {
          Object.assign(part, before); // somebody is in the way: wait
          continue;
        }
      }
      if (task.kind === "turn") part.rotation = (part.rotation ?? 0) + (task.angle - (part.rotation ?? 0)) * share;
      task.left -= STEP;
      if (task.left > 1e-9) continue;
      if (task.kind === "timer") done.push([task, true, EVENTS.TIMER_ENDED, { timer: task.name }]);
      else if (task.kind === "wait") done.push([task, true]);
      else done.push([task, true, EVENTS.MOVE_FINISHED, { part: task.part }]);
    }
    for (const [task, value, name, values] of done) {
      this.state.tasks.splice(this.state.tasks.indexOf(task), 1);
      if (task.wait) this.state.queue.push({ type: "resume", id: task.id, wait: task.wait, value });
      if (name) this.state.queue.push({ type: "own", id: task.id, name, values });
    }
  }

  // ---- Walking, seeing ----

  #place(id) {
    const o = this.state.objects[id];
    return o.holder ? this.#place(o.holder) : { x: o.x, y: o.y };
  }

  #characters() {
    return Object.values(this.state.objects).filter((o) => this.mission.definitions[o.definition].character);
  }

  #boxes(onlyParts = false) {
    const boxes = onlyParts ? [] : [...this.mission.walls];
    for (const o of Object.values(this.state.objects))
      for (const part of Object.values(o.parts)) {
        if (!part.box) continue;
        const a = rad(o.rotation);
        const x = o.x + (part.x ?? 0) * Math.cos(a) - (part.y ?? 0) * Math.sin(a);
        const y = o.y + (part.x ?? 0) * Math.sin(a) + (part.y ?? 0) * Math.cos(a);
        const turned = Math.abs(Math.sin(a)) > 0.5;
        const [w, h] = turned ? [part.box[1], part.box[0]] : part.box;
        boxes.push({ x: x - w / 2, y: y - h / 2, w, h, owner: o.id });
      }
    return boxes;
  }

  #walk(o, task) {
    if (!task.path) return false;
    let left = task.speed * STEP;
    while (left > 0 && task.path.length) {
      const next = task.path[0];
      const d = distance(o, next);
      if (d > 1e-6) o.rotation = (Math.atan2(next.y - o.y, next.x - o.x) * 180) / Math.PI;
      const go = Math.min(d, left);
      const to = d > 1e-6 ? { x: o.x + ((next.x - o.x) / d) * go, y: o.y + ((next.y - o.y) / d) * go } : next;
      if (this.#boxes(true).some((b) => touches(b, to, 0.28) && !touches(b, o, 0.28))) return false;
      o.x = to.x;
      o.y = to.y;
      left -= go;
      if (go >= d - 1e-9) task.path.shift();
      if (go === 0 && d > 1e-6) break;
    }
    return task.path.length ? undefined : true;
  }

  // Shortest way on a fine raster, ending at the reachable spot closest to the target
  #route(from, target) {
    const cell = 0.25;
    const { width, height } = this.mission;
    const cols = Math.round(width / cell);
    const rows = Math.round(height / cell);
    const boxes = this.#boxes();
    const at = (i) => ({ x: ((i % cols) + 0.5) * cell, y: (Math.floor(i / cols) + 0.5) * cell });
    const free = (p) => !boxes.some((b) => touches(b, p, 0.3));
    const start = Math.floor(from.y / cell) * cols + Math.floor(from.x / cell);
    const previous = new Map([[start, -1]]);
    const frontier = [start];
    let best = start;
    for (let n = 0; n < frontier.length; n++) {
      const i = frontier[n];
      if (distance(at(i), target) < distance(at(best), target)) best = i;
      const c = i % cols;
      const r = Math.floor(i / cols);
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (c + dc < 0 || c + dc >= cols || r + dr < 0 || r + dr >= rows) continue;
        const j = (r + dr) * cols + c + dc;
        if (previous.has(j) || !free(at(j))) continue;
        previous.set(j, i);
        frontier.push(j);
      }
    }
    if (distance(at(best), target) > 1) return null;
    const cells = [];
    for (let i = best; i !== -1; i = previous.get(i)) cells.unshift(at(i));
    const path = [];
    let here = { x: from.x, y: from.y };
    for (let i = 0; i < cells.length; ) {
      let far = i;
      for (let j = cells.length - 1; j > i; j--)
        if (!boxes.some((b) => crosses(b, here, cells[j], 0.29))) {
          far = j;
          break;
        }
      here = cells[far];
      path.push(here);
      i = far + 1;
    }
    return path;
  }

  #look() {
    const android = Object.values(this.state.objects).find((o) => o.definition === "Android");
    const boxes = this.#boxes();
    for (const o of Object.values(this.state.objects)) {
      const view = this.view(o.id);
      if (!view) continue;
      const d = distance(view, android);
      const angle = (Math.atan2(android.y - view.y, android.x - view.x) * 180) / Math.PI;
      const off = Math.abs(((angle - view.direction + 540) % 360) - 180);
      const sees = d <= view.range && off <= view.angle / 2 && !boxes.some((b) => crosses(b, view, android, 0));
      if (sees === o.seesAndroid) continue;
      o.seesAndroid = sees;
      this.#queueEvent(o.id, sees ? EVENTS.ANDROID_NOTICED : EVENTS.ANDROID_LOST, {
        android: { $ref: android.id },
      });
    }
  }

  view(id) {
    const o = this.state.objects[id];
    const view = this.mission.definitions[o.definition].view;
    if (!view) return null;
    return { x: o.x, y: o.y, direction: o.rotation + (o.parts.head?.rotation ?? 0), ...view };
  }

  // ---- The player ----

  walkAndroid(place) {
    this.state.intent = null;
    this.#ops.walk("android", 0, place);
  }

  // The android walks there first, then picks up the object or calls the action
  use(id, action) {
    this.walkAndroid({ $ref: id });
    this.state.intent = { id, action };
  }

  announce(sender, name) {
    this.#queueEvent(sender, name, {});
  }

  #runIntent() {
    const intent = this.state.intent;
    if (!intent || this.state.tasks.some((t) => t.kind === "walk" && t.id === "android")) return;
    this.state.intent = null;
    const o = this.state.objects[intent.id];
    if (!o || o.holder || this.#ops.distance("android", intent.id) > 1.3)
      return this.#log("player", `The android cannot reach ${o?.name ?? "it"}`);
    if (intent.action) {
      this.state.queue.push({ type: "call", caller: "android", id: intent.id, action: intent.action, values: {} });
    } else {
      o.holder = "android";
      this.#queueEvent(o.id, EVENTS.PICKED_UP, { by: { $ref: "android" } });
    }
  }
}

function describe(values, name) {
  const parts = Object.entries(values).map(([k, v]) => `${k}: ${v?.$ref ? name(v.$ref) : v}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

function touches(box, point, radius) {
  const x = Math.max(box.x, Math.min(point.x, box.x + box.w));
  const y = Math.max(box.y, Math.min(point.y, box.y + box.h));
  return Math.hypot(point.x - x, point.y - y) < radius;
}

function crosses(box, a, b, margin) {
  let from = 0;
  let to = 1;
  for (const [p, d, low, high] of [
    [a.x, b.x - a.x, box.x - margin, box.x + box.w + margin],
    [a.y, b.y - a.y, box.y - margin, box.y + box.h + margin],
  ]) {
    if (Math.abs(d) < 1e-9) {
      if (p < low || p > high) return false;
      continue;
    }
    const t1 = (low - p) / d;
    const t2 = (high - p) / d;
    from = Math.max(from, Math.min(t1, t2));
    to = Math.min(to, Math.max(t1, t2));
  }
  return from <= to;
}
