// PROTOTYPE. Runs a copy of the Mission. Object Code runs directly in the page here,
// not isolated as decided in ADR 0009: this file answers questions about the editor only.
import { FLOORS } from "./mission.js";
import { boxesOf, clamp, crossings, groundAt, lineFree, nearest, outOf, partPlace, rad, topAt } from "./geometry.js";
export const DT = 1 / 60;
const R = 0.35;
export const EVENTS = { MISSION_STARTED: "mission started", ACTION_PERFORMED: "action performed", ACTION_REFUSED: "action refused", PICKED_UP: "picked up", PUT_DOWN: "put down", ANDROID_GLIMPSED: "android glimpsed", ANDROID_NOTICED: "android noticed", ANDROID_LOST: "android lost", NOISE_HEARD: "noise heard", ENTERED: "entered", LEFT: "left", MOVEMENT_BLOCKED: "movement blocked" };
const NAMES = ["self", "on", "action", "send", "refuse", "wait", "behave", "find", "log", "mission", "__tick", ...Object.keys(EVENTS)];
class Refusal extends Error {}
class Endless extends Error {}

/** Puts a counter into each loop, so that an endless one can be stopped. */
function guarded(code) {
  let out = "", last = 0;
  for (const m of code.matchAll(/\b(?:while|for)\s*(?:await\s*)?\(/g)) {
    let i = m.index + m[0].length, depth = 1;
    while (i < code.length && depth) depth += { "(": 1, ")": -1 }[code[i++]] ?? 0;
    while (/\s/.test(code[i] ?? "")) i++;
    if (i < last) continue;
    if (code[i] === "{") { out += code.slice(last, i + 1) + "__tick();"; last = i + 1; }
    else if (code[i] === ";") { out += code.slice(last, i) + " __tick()"; last = i; }
  }
  return out + code.slice(last);
}
export function compile(code, file = "check") {
  return new Function(...NAMES, `"use strict"; ${guarded(code)}\n//# sourceURL=code-${file}.js`);
}
/** null, or the mistake and roughly its line: the first from which on the beginning fails in the same way. */
export function syntaxError(code) {
  const attempt = (text) => { try { compile(text); return null; } catch (e) { return e.message; } };
  const message = attempt(code);
  if (!message) return null;
  const lines = code.split("\n");
  let line = lines.length;
  while (line > 1 && attempt(lines.slice(0, line - 1).join("\n")) === message) line--;
  return { message, line };
}

export function createPlay(mission, { from, onLog, onSound }) {
  const defs = mission.definitions;
  const objects = mission.instances.map((i) => ({
    ...structuredClone(i), moved: {}, lights: {}, available: {}, handlers: [], actions: {}, routine: null, waiting: null, off: false, holder: null, gone: false,
    values: { ...Object.fromEntries(defs[i.def].properties.map((p) => [p.name, structuredClone(p.default)])), ...structuredClone(i.values) },
    front: 0, state: "calm", sees: false, unseen: 0, lastSeen: null, distance: 0, speed: 0, inside: new Set(),
  }));
  const byId = (id) => objects.find((o) => o.id === id);
  const android = objects.find((o) => o.def === "android");
  if (from) Object.assign(android, from);
  const s = { time: 0, steps: 0, result: null, carried: [], noises: [], vy: 0, grounded: true, climb: null, target: null, stride: 0 };
  let queue = [], waits = [], starts = [], ticks = 0;
  const log = (entry) => onLog({ time: s.time, ...entry });
  const def = (o) => defs[o.def];
  const here = (o) => !o.gone && !o.holder;
  const solids = (wanted = (p) => p.blocks) => objects.filter(here).flatMap((o) => boxesOf(o, def(o), wanted));
  const characters = () => objects.filter((o) => def(o).character && here(o));

  // ---- Object Code
  function failed(o, error) {
    const line = Number(new RegExp(`code-${o.def}\\.js:(\\d+)`).exec(error?.stack ?? "")?.[1]) - 2 || undefined;
    if (error instanceof Endless) {
      o.off = true;
      o.routine = null;
      waits = waits.filter((w) => w.o !== o);
      log({ kind: "error", id: o.id, def: o.def, line, text: "ran too long without a pause. Its code is switched off until the end of the run" });
    } else log({ kind: "error", id: o.id, def: o.def, line, text: error?.message ?? String(error) });
  }
  function run(o, flow, task, refused) {
    ticks = 0;
    o.flow = flow;
    let result;
    try { result = task(); } catch (e) { return e instanceof Refusal && refused ? refused(e.message) : (failed(o, e), false); }
    result?.catch?.((e) => { if (!flow.dead) failed(o, e); });
    return true;
  }
  function pending(o, text, done, value) {
    const flow = o.flow;
    if (flow.dead) return new Promise(() => {});
    return new Promise((resolve) => waits.push({ o, flow, text, done, resolve: () => { o.flow = flow; resolve(value?.()); } }));
  }
  const send = (sender, name, data = {}) => queue.push({ type: "event", sender, name, data });
  const ref = (me, o) => {
    if (!o) return null;
    me.refs ??= {};
    return (me.refs[o.id] ??= wrap(me, o));
  };
  const decode = (me, v, type) => (type === "reference" ? ref(me, byId(v)) : type === "references" ? v.map((id) => ref(me, byId(id))).filter(Boolean) : v);
  const placeOf = (p) => (p?.$o ? p.$o : p);
  function wrapPart(me, o, name) {
    const part = def(o).parts.find((p) => p.name === name);
    if (!part) throw new TypeError(`"${o.name}" has no Part "${String(name)}". It has: ${def(o).parts.map((p) => p.name).join(", ")}`);
    const mine = () => { if (me !== o) throw new TypeError("Only an object itself can change its Parts"); };
    const move = (to, seconds, text) => {
      mine();
      const m = (o.moved[name] ??= { x: 0, y: 0, z: 0, turn: 0 });
      const start = { ...m };
      let t = 0, blocked = false;
      return pending(o, text, () => {
        const before = { ...m };
        const k = seconds ? Math.min(1, (t + DT) / seconds) : 1;
        for (const key in to) m[key] = start[key] + (to[key] - start[key]) * k;
        if (part.blocks && characters().some((c) => boxesOf(o, { parts: [part] }).some((b) => nearest(b, c.x, c.z).far < R && c.y < b.y1 && c.y + 1.7 > b.y0))) {
          Object.assign(m, before);
          if (!blocked) send(o, EVENTS.MOVEMENT_BLOCKED, { part: name });
          blocked = true;
          return false;
        }
        t += DT;
        return k === 1;
      });
    };
    return {
      moveTo: (place, seconds = 0) => move(place, seconds, `moving "${name}"`),
      turnTo: (turn, seconds = 0) => move({ turn }, seconds, `turning "${name}"`),
      get light() { return o.lights[name] ?? null; },
      set light(v) { mine(); o.lights[name] = v; },
    };
  }
  function wrap(me, o) {
    const common = {
      $o: o, id: o.id, name: o.name,
      get x() { return o.x; }, get z() { return o.z; }, get seesAndroid() { return o.sees; },
      carries: (x) => x?.$o.holder === o.id, hasTag: (t) => o.tags.includes(t),
      distanceTo: (x) => Math.hypot(o.x - x.$o.x, o.z - x.$o.z), isAvailable: (a) => o.available[a] !== false,
      call: (action, data = {}) => queue.push({ type: "action", o, caller: me, action, data }),
      parts: new Proxy({}, { get: (_, name) => wrapPart(me, o, name) }),
    };
    const mine = {
      on: (name, handler) => o.handlers.push({ name, handler, own: true }),
      setAvailable: (a, yes) => (o.available[a] = yes),
      walkTo: (place, speed = 1.4, atMost) => walk(o, placeOf(place), speed, atMost),
      playSound: (sound) => onSound(sound), remove: () => (o.gone = true),
    };
    return new Proxy({}, {
      get(_, key) {
        if (key in common) return common[key];
        if (typeof key === "symbol" || key === "then") return undefined;
        if (key in mine) { if (me === o) return mine[key]; throw new TypeError(`Only an object itself can use ${key}()`); }
        const p = def(o).properties.find((q) => q.name === key);
        if (!p) throw new TypeError(`"${o.name}" has no Property "${key}"`);
        return decode(me, o.values[key], p.type);
      },
      set(_, key, value) {
        if (me !== o) throw new TypeError(`"${key}" belongs to "${o.name}": ask it through an action instead`);
        if (!def(o).properties.some((q) => q.name === key)) throw new TypeError(`"${o.name}" has no Property "${key}"`);
        o.values[key] = value?.$o ? value.$o.id : value;
        return true;
      },
    });
  }
  const end = (result) => { s.result ??= result; };
  for (const o of objects) {
    const d = def(o);
    if (!d.code.trim()) continue;
    const api = {
      self: ref(o, o),
      on: (name, handler) => o.handlers.push({ name, handler }),
      action: (name, handler) => { if (!d.actions?.some((a) => a.name === name)) throw new TypeError(`No action "${name}" is declared`); o.actions[name] = handler; },
      send: (name, data) => send(o, name, data),
      refuse: (reason) => { throw new Refusal(reason); },
      wait: (seconds) => { let t = 0; return pending(o, `waiting ${seconds} s`, () => (t += DT) >= seconds - 1e-6); },
      behave: (routine) => { if (o.flow.dead) return; stop(o); const flow = { dead: false, name: routine.name || "unnamed" }; o.routine = flow; starts.push({ o, flow, routine }); },
      find: (tag) => objects.filter((x) => x.tags.includes(tag) && !x.gone).map((x) => ref(o, x)),
      log: (...v) => log({ kind: "note", id: o.id, def: o.def, text: v.map((x) => x?.$o?.name ?? String(x)).join(" ") }),
      mission: { solve: () => end({ solved: true }), fail: (reason) => end({ solved: false, reason }) },
      __tick: () => { if (++ticks > 300000) throw new Endless(); },
      ...EVENTS,
    };
    const flow = { dead: false };
    try { const start = compile(d.code, o.def); run(o, flow, () => start(...NAMES.map((n) => api[n]))); }
    catch (e) { const at = syntaxError(d.code); log({ kind: "error", id: o.id, def: o.def, line: at?.line, text: `The code cannot be read: ${e.message}. The object does nothing` }); }
  }
  function stop(o) {
    if (!o.routine) return;
    o.routine.dead = true;
    waits = waits.filter((w) => w.flow !== o.routine);
    o.routine = null;
  }

  // ---- Walking guards
  const CELL = 0.25, W = Math.round(mission.size.x / CELL) + 1, D = Math.round(mission.size.z / CELL) + 1;
  const cellOf = (x, z) => clamp(Math.round((z + mission.size.z / 2) / CELL), 0, D - 1) * W + clamp(Math.round((x + mission.size.x / 2) / CELL), 0, W - 1);
  const at = (i) => ({ x: (i % W) * CELL - mission.size.x / 2, z: Math.floor(i / W) * CELL - mission.size.z / 2 });
  let free = null;
  function findWay(o, to) {
    if (!free) {
      const boxes = objects.filter((x) => here(x) && x.def !== "door").flatMap((x) => boxesOf(x, def(x), (p) => p.blocks));
      free = Array.from({ length: W * D }, (_, i) => { const p = at(i); return !boxes.some((b) => nearest(b, p.x, p.z).far < R + 0.03); });
    }
    const near = (p) => { let best = -1, d = Infinity; for (let i = 0; i < free.length; i++) { const q = at(i), e = Math.hypot(q.x - p.x, q.z - p.z); if (free[i] && e < d) [best, d] = [i, e]; } return best; };
    const start = near(o), goal = near(to);
    const from = new Map([[start, -1]]), cost = new Map([[start, 0]]), open = [start];
    while (open.length) {
      let k = 0;
      for (let j = 1; j < open.length; j++) if (cost.get(open[j]) < cost.get(open[k])) k = j;
      const i = open.splice(k, 1)[0];
      if (i === goal) break;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const cx = (i % W) + dx, cz = Math.floor(i / W) + dz, j = cz * W + cx;
        if (cx < 0 || cz < 0 || cx >= W || cz >= D || !free[j]) continue;
        const c = cost.get(i) + Math.hypot(dx, dz);
        if (c < (cost.get(j) ?? Infinity) - 1e-6) { if (!cost.has(j)) open.push(j); cost.set(j, c); from.set(j, i); }
      }
    }
    if (!from.has(goal)) return [];
    const way = [];
    for (let i = goal; i !== start && i >= 0; i = from.get(i)) way.unshift(at(i));
    return way;
  }
  function walk(o, to, speed, atMost = Infinity) {
    let way = null, t = 0;
    return pending(o, `walking to ${to.name ?? "a place"}`, () => {
      way ??= findWay(o, to);
      if ((t += DT) > atMost || !way.length) return true;
      const p = way[0], d = Math.hypot(p.x - o.x, p.z - o.z);
      const wanted = (Math.atan2(p.x - o.x, p.z - o.z) * 180) / Math.PI;
      const turn = ((wanted - o.turn + 540) % 360) - 180;
      if (d > 0.05) o.turn += clamp(turn, -6, 6);
      if (Math.abs(turn) > 50 && d > 0.05) return false;
      const k = Math.min(1, (speed * DT) / (d || 1));
      const x = o.x + (p.x - o.x) * k, z = o.z + (p.z - o.z) * k;
      if (Math.hypot(x - android.x, z - android.z) < 2 * R && Math.hypot(x - android.x, z - android.z) < Math.hypot(o.x - android.x, o.z - android.z)) return true;
      if (solids().some((b) => nearest(b, x, z).far < R - 0.05 && b.y0 < 1.7)) return false;
      o.distance += Math.hypot(x - o.x, z - o.z);
      o.speed = speed;
      [o.x, o.z] = [x, z];
      if (k === 1) way.shift();
      return !way.length;
    });
  }

  // ---- The game's own rules
  function deliver() {
    const now = queue;
    queue = [];
    for (const q of now) {
      if (q.type === "event") {
        const heard = objects.filter((o) => !o.off && !o.gone && o.handlers.some((h) => h.name === q.name && (!h.own || o === q.sender)));
        log({ kind: "event", id: q.sender?.id, name: q.name, heard: heard.map((o) => o.id), text: q.data.reason ?? q.data.action ?? "" });
        for (const o of heard) {
          const data = Object.fromEntries(Object.entries(q.data).map(([k, v]) => [k, v?.def ? ref(o, v) : v]));
          for (const h of o.handlers) if (h.name === q.name && (!h.own || o === q.sender)) run(o, { dead: false }, () => h.handler({ name: q.name, sender: ref(o, q.sender), ...data }));
        }
      } else {
        const { o, action, caller } = q;
        const refused = (reason) => send(o, EVENTS.ACTION_REFUSED, { action, reason: `${action}: ${reason}` });
        if (o.off || !def(o).actions?.some((a) => a.name === action)) refused("nothing happens");
        else if (o.available[action] === false) refused("not available now");
        else if (!o.actions[action] || run(o, { dead: false }, () => o.actions[action]({ caller: ref(o, caller), ...q.data }), (r) => (refused(r), false))) send(o, EVENTS.ACTION_PERFORMED, { action });
      }
    }
  }
  function notice(boxes) {
    for (const o of objects) {
      const d = def(o);
      if (!d.watcher || o.gone) continue;
      const eye = eyeOf(o, d, o.values), v = o.values;
      const far = Math.hypot(android.x - eye.x, android.z - eye.z) || 0.01;
      const angle = Math.atan2(android.x - eye.x, android.z - eye.z);
      const turn = Math.atan2(Math.sin(angle - eye.a), Math.cos(angle - eye.a));
      const list = crossings(boxes, eye.x, eye.z, angle, far);
      o.sees = far < v.viewRange && Math.abs(turn) < rad(v.viewAngle / 2) && (s.crouching ? [1.05, 0.7] : [1.7, 1.1]).some((h) => lineFree(list, eye.y, far, android.y + h));
      const grow = v.viewRange / Math.max(0.01, v.noticeTime);
      const data = { android, place: { x: android.x, z: android.z } };
      if (o.sees) {
        o.unseen = 0;
        o.lastSeen = data.place;
        if (o.state === "noticed") continue;
        if (!o.front) send(o, EVENTS.ANDROID_GLIMPSED, data);
        o.front += grow * DT;
        if (o.front >= far) { o.state = "noticed"; o.front = v.viewRange; send(o, EVENTS.ANDROID_NOTICED, data); }
      } else if (o.state === "noticed") {
        if ((o.unseen += DT) >= v.loseTime) { o.state = "calm"; o.front = 0; send(o, EVENTS.ANDROID_LOST, { android, place: o.lastSeen }); }
      } else o.front = Math.max(0, o.front - grow * DT * 0.5);
    }
  }
  function noise(kind) {
    const reach = { walk: 2, run: 6 }[kind] * FLOORS[floorAt(mission, android.x, android.z)].factor;
    s.noises.push({ x: android.x, z: android.z, reach, age: 0 });
    for (const o of objects) if (def(o).hears && o.state === "calm" && Math.hypot(o.x - android.x, o.z - android.z) < reach) send(o, EVENTS.NOISE_HEARD, { place: { x: android.x, z: android.z } });
  }
  function moveAndroid(input) {
    const v = android.values, a = android, boxes = solids();
    const tops = boxes.filter((b) => b.part.walkable);
    a.speed = 0;
    if (s.climb) {
      const c = s.climb, k = (c.t = Math.min(1, c.t + DT / 0.7));
      a.y = c.y0 + (c.y1 - c.y0) * Math.min(1, k * 1.5);
      const f = clamp(k * 2 - 1, 0, 1);
      [a.x, a.z] = [c.x0 + (c.x1 - c.x0) * f, c.z0 + (c.z1 - c.z0) * f];
      if (k === 1) s.climb = null;
      return;
    }
    if (input.crouch) s.crouching = !s.crouching;
    const length = Math.hypot(input.x, input.z);
    if (length) a.turn = (Math.atan2(input.x, input.z) * 180) / Math.PI;
    if (input.run && length) s.crouching = false;
    if (input.jump && s.grounded) {
      s.crouching = false;
      const x1 = a.x + Math.sin(rad(a.turn)) * 0.75, z1 = a.z + Math.cos(rad(a.turn)) * 0.75;
      const y1 = groundAt(tops, x1, z1, a.y + v.climbHeight);
      if (y1 > a.y + 0.26) { s.climb = { t: 0, x0: a.x, y0: a.y, z0: a.z, x1, y1, z1 }; return; }
      s.vy = Math.sqrt(2 * 20 * v.jumpHeight);
      s.grounded = false;
    }
    const speed = length ? (s.crouching ? 1.2 : input.run ? v.runSpeed : v.walkSpeed) : 0;
    let x = a.x + (input.x / (length || 1)) * speed * DT, z = a.z + (input.z / (length || 1)) * speed * DT;
    for (let i = 0; i < 3; i++) for (const b of boxes) {
      const n = nearest(b, x, z), top = topAt(b, n.cx);
      if (a.y >= top - 0.01 || a.y + 1.7 < b.y0 || n.far >= R || (b.part.walkable && top <= a.y + 0.25)) continue;
      const [ox, oz] = n.far > 1e-6 ? outOf(((n.lx - n.cx) / n.far) * (R - n.far), ((n.lz - n.cz) / n.far) * (R - n.far), b.a) : [0, 0.02];
      x += ox; z += oz;
    }
    x = clamp(x, -mission.size.x / 2, mission.size.x / 2); z = clamp(z, -mission.size.z / 2, mission.size.z / 2);
    const moved = Math.hypot(x - a.x, z - a.z);
    [a.x, a.z] = [x, z];
    a.distance += moved;
    a.speed = moved / DT;
    if (s.grounded && (s.stride += moved) > (a.speed > 3 ? 1.3 : 0.75)) { s.stride = 0; if (!s.crouching) noise(a.speed > 3 ? "run" : "walk"); }
    const ground = groundAt(tops, x, z, a.y + 0.25, 0.15);
    if (s.grounded && a.y - ground > 0.26) s.grounded = false;
    if (s.grounded) { a.y = ground; return; }
    a.y += s.vy * DT;
    s.vy -= 20 * DT;
    if (s.vy <= 0 && a.y <= ground) { a.y = ground; s.vy = 0; s.grounded = true; }
  }
  function use(input, boxes) {
    s.target = null;
    let best = Infinity;
    for (const o of objects) {
      const d = def(o), act = d.actions?.find((x) => x.label);
      if (!here(o) || (!act && !d.pickUp)) continue;
      const p = partPlace(o, d.parts[0]);
      const far = Math.hypot(p.x - android.x, p.z - android.z, p.y - android.y - 1.1);
      if (far > android.values.reach + 0.3 || far > best) continue;
      best = far;
      s.target = { id: o.id, label: act?.label ?? "Pick up", action: act?.name };
    }
    if (!input.use || !s.target) return;
    const o = byId(s.target.id);
    if (s.target.action) queue.push({ type: "action", o, caller: android, action: s.target.action, data: {} });
    else { o.holder = android.id; s.carried.push(o.id); send(o, EVENTS.PICKED_UP, { who: android }); }
  }
  function areas() {
    for (const o of objects) {
      if (def(o).invisible !== "area") continue;
      for (const c of characters()) {
        const inside = boxesOf(o, def(o), () => true).some((b) => nearest(b, c.x, c.z).far === 0 && c.y >= b.y0 - 0.01 && c.y < b.y1);
        if (inside === o.inside.has(c.id)) continue;
        inside ? o.inside.add(c.id) : o.inside.delete(c.id);
        send(o, inside ? EVENTS.ENTERED : EVENTS.LEFT, { who: c });
      }
    }
  }
  send(null, EVENTS.MISSION_STARTED);
  /** One Simulation Step. Waiting code goes on in microtasks, so the caller awaits it. */
  async function step(input) {
    if (s.result) return;
    s.steps++;
    s.time += DT;
    for (const o of objects) o.speed = 0;
    const settled = waits.filter((w) => w.done());
    waits = waits.filter((w) => !settled.includes(w));
    for (const w of settled) { ticks = 0; w.resolve(); await null; await null; await null; await null; }
    moveAndroid(input);
    use(input);
    notice(solids((p) => p.blocksView));
    areas();
    deliver();
    for (const { o, flow, routine } of starts.splice(0)) if (!flow.dead && !o.off) run(o, flow, routine);
    await null; await null; await null;
    for (const n of s.noises) n.age += DT;
    s.noises = s.noises.filter((n) => n.age < 0.5);
  }
  const busyWith = (o) => {
    if (o.off) return "switched off after an endless loop";
    const waiting = waits.filter((w) => w.o === o && (w.flow === o.routine || !o.routine)).map((w) => w.text).join(", ");
    return o.routine ? `${o.routine.name}()${waiting ? `, ${waiting}` : ", finished"}` : waiting || "nothing";
  };
  return { s, objects, byId, android, step, busyWith };
}

export function eyeOf(o, d, values) {
  const part = d.parts.find((p) => p.name === d.eyePart);
  const p = part ? partPlace(o, part) : o;
  return { x: p.x, z: p.z, y: o.y + values.eyeHeight, a: rad(p.turn) };
}
export const floorAt = (mission, x, z) => mission.floor.tiles[`${Math.floor(x)},${Math.floor(z)}`]?.type ?? mission.floor.basic;
