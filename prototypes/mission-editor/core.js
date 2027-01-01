// PROTOTYPE. What is being edited, and everything that can be done to it. All three variants
// and the stand-in for an AI assistant change the Mission through `change`, one undo step each.
import { bring, MODELS, makeMission, READY } from "./mission.js";
import { boxesOf, clamp, groundAt, nearest, outOf, rad } from "./geometry.js";
import { EVENTS, syntaxError } from "./play.js";

export const S = {
  mission: makeMission(), sel: new Set(), tool: { type: "select" }, snap: 1, angle: 90,
  links: "selected", fields: "selected", gameLight: false, hideWalls: false, reach: false,
  undo: [], redo: [], history: [], unsaved: false, file: "the-locked-hall.json",
  play: null, paused: false, log: [], codeDef: "warning", mark: null, hoverEvent: null, hoverId: null,
};
export const defOf = (i) => S.mission.definitions[i.def];
export const inst = (id) => S.mission.instances.find((i) => i.id === id);
export const valueOf = (i, p) => (p.name in i.values ? i.values[p.name] : p.default);
export const selected = () => [...S.sel].map(inst).filter(Boolean);
export const isRef = (p) => p.type === "reference" || p.type === "references";

// ---- Changes
let before = null;
export const begin = () => (before = structuredClone(S.mission));
/** The Mission reaches as far as what is in it. It grows by itself, but shrinks only when asked. */
function content(m) {
  const b = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  const take = (x, z, r = 0) => { b.x0 = Math.min(b.x0, Math.floor(x - r)); b.x1 = Math.max(b.x1, Math.ceil(x + r)); b.z0 = Math.min(b.z0, Math.floor(z - r)); b.z1 = Math.max(b.z1, Math.ceil(z + r)); };
  for (const i of m.instances) {
    take(i.x, i.z);
    // A wall may stand on the edge, so 0.15 m may stick out.
    for (const p of boxesOf(i, m.definitions[i.def])) for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const [x, z] = outOf((sx * p.w) / 2, (sz * p.d) / 2, p.a);
      take(p.x + x - Math.sign(x) * Math.min(0.15, Math.abs(x)), p.z + z - Math.sign(z) * Math.min(0.15, Math.abs(z)));
    }
  }
  for (const key of Object.keys(m.floor.tiles)) { const [x, z] = key.split(",").map(Number); take(x + 0.5, z + 0.5, 0.4); }
  return b;
}
export function grow(m) {
  const b = content(m), s = m.size;
  m.size = { x0: Math.min(s.x0, b.x0), z0: Math.min(s.z0, b.z0), x1: Math.max(s.x1, b.x1), z1: Math.max(s.z1, b.z1) };
}
export const trim = () => change("Cut off empty edges", (m) => (m.size = content(m)));
export function commit(label, by = "you") {
  grow(S.mission);
  S.undo.push({ mission: before, label, by });
  S.redo = [];
  S.history.push({ label, by });
  S.unsaved = true;
}
export function change(label, fn, by) {
  begin();
  const result = fn(S.mission);
  commit(label, by);
  return result;
}
export function travel(from, to) {
  const step = S[from].pop();
  if (!step) return;
  S[to].push({ ...step, mission: S.mission });
  S.mission = step.mission;
  S.history.push({ label: `${from === "undo" ? "Undone" : "Done again"}: ${step.label}`, by: "you" });
  S.unsaved = true;
  S.sel = new Set([...S.sel].filter(inst));
}
const freeId = (m, def) => { let n = 1; while (m.instances.some((i) => i.id === `${def}-${n}`)) n++; return `${def}-${n}`; };
export function add(m, def, at) {
  const id = freeId(m, def);
  m.instances.push({ id, name: `${m.definitions[def].name} ${id.split("-").pop()}`, def, tags: [], x: 0, y: 0, z: 0, turn: 0, values: {}, ...at });
  return id;
}
/** Copies lead to copies: a copied door is linked to the copied button. */
export function duplicate(ids) {
  return change(`Copy ${ids.length === 1 ? inst(ids[0]).name : `${ids.length} objects`}`, (m) => {
    const made = new Map();
    for (const id of ids) {
      const i = m.instances.find((x) => x.id === id);
      const { id: _, name: __, ...rest } = structuredClone(i);
      made.set(id, add(m, i.def, { ...rest, x: i.x + 1, z: i.z + 1 }));
    }
    for (const id of made.values()) {
      const i = m.instances.find((x) => x.id === id);
      for (const p of m.definitions[i.def].properties) {
        if (!isRef(p) || !i.values[p.name]) continue;
        const v = i.values[p.name];
        i.values[p.name] = Array.isArray(v) ? v.map((x) => made.get(x) ?? x) : made.get(v) ?? v;
      }
    }
    return [...made.values()];
  });
}
export const snapped = (v, free) => (S.snap && !free ? Math.round(v / S.snap) * S.snap : Math.round(v * 100) / 100);
export const solidBoxes = (leaveOut = new Set()) => S.mission.instances.filter((i) => !leaveOut.has(i.id)).flatMap((i) => boxesOf(i, defOf(i)));

// ---- Who is linked with whom
const facts = new Map();
/** What a piece of Object Code sends and listens to, read from its text. */
export function factsOf(code) {
  if (facts.has(code)) return facts.get(code);
  const plain = code.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  const line = (index) => plain.slice(0, index).split("\n").length;
  const all = (pattern) => [...plain.matchAll(pattern)].map((m) => ({ name: EVENTS[m.groups.name] ?? m.groups.name.replace(/^["'`]|["'`]$/g, ""), own: Boolean(m.groups.own), line: line(m.index) }));
  const name = `(?<name>"[^"]*"|'[^']*'|[A-Z_]{3,})`;
  const found = {
    sends: all(new RegExp(`(?<own>)\\bsend\\(\\s*${name}`, "g")),
    hears: all(new RegExp(`(?<own>self\\.)?\\bon\\(\\s*${name}`, "g")),
    uses: all(/(?<own>)\bself\.(?<name>[a-zA-Z]\w*)/g),
    solves: /mission\.solve\(/.test(plain),
  };
  facts.set(code, found);
  return found;
}
const gameSends = (d) => [
  ...(d.watcher ? [EVENTS.ANDROID_GLIMPSED, EVENTS.ANDROID_NOTICED, EVENTS.ANDROID_LOST] : []), ...(d.hears ? [EVENTS.NOISE_HEARD] : []),
  ...(d.invisible === "area" ? [EVENTS.ENTERED, EVENTS.LEFT] : []), ...(d.pickUp ? [EVENTS.PICKED_UP] : []), ...(d.actions?.length ? [EVENTS.ACTION_PERFORMED, EVENTS.ACTION_REFUSED] : []),
];
/** Every Object Event of the Mission with the objects that send it and those that listen. */
export function eventTable() {
  const table = new Map();
  const row = (name) => table.get(name) ?? table.set(name, { name, game: Object.values(EVENTS).includes(name), from: [], to: [] }).get(name);
  for (const i of S.mission.instances) {
    const d = defOf(i), f = factsOf(d.code);
    for (const e of f.sends) row(e.name).from.push({ id: i.id, def: i.def, line: e.line });
    for (const name of gameSends(d)) row(name).from.push({ id: i.id, def: i.def });
    for (const e of f.hears) row(e.name).to.push({ id: i.id, def: i.def, line: e.line, own: e.own });
  }
  row(EVENTS.MISSION_STARTED).from.push({ id: null });
  return [...table.values()].filter((e) => !e.game || e.to.length).sort((a, b) => a.game - b.game || a.name.localeCompare(b.name));
}
/** Lines to draw: references are data and exact, events are read from the code. */
export function links() {
  const found = [];
  for (const i of S.mission.instances) for (const p of defOf(i).properties) {
    if (!isRef(p)) continue;
    const ids = [valueOf(i, p)].flat().filter((id) => id && inst(id));
    if (p.type === "references") ids.forEach((id, n) => found.push({ kind: "route", from: n ? ids[n - 1] : ids.at(-1), to: id, label: String(n + 1), owner: i.id }));
    else for (const id of ids) found.push({ kind: "reference", from: i.id, to: id, label: p.name, owner: i.id });
  }
  // One line for two objects, however many events run between them.
  const pairs = new Map();
  for (const e of eventTable()) if (!e.game) for (const a of e.from) for (const b of e.to) {
    if (a.id === b.id || b.own) continue;
    const key = `${a.id}>${b.id}`;
    if (!pairs.has(key)) found.push(pairs.set(key, { kind: "event", from: a.id, to: b.id, events: new Set() }).get(key));
    pairs.get(key).events.add(e.name);
  }
  for (const l of pairs.values()) l.label = [...l.events].join(", ");
  return found;
}
export const usedBy = (ids) => S.mission.instances.filter((i) => !ids.has(i.id)).flatMap((i) => defOf(i).properties.filter((p) => isRef(p) && [valueOf(i, p)].flat().some((v) => ids.has(v))).map((p) => ({ i, p })));

// ---- Checks while editing
const syntax = new Map();
export const syntaxOf = (code) => (syntax.has(code) ? syntax.get(code) : syntax.set(code, syntaxError(code)).get(code));
const API = new Set(["on", "call", "setAvailable", "isAvailable", "parts", "playSound", "walkTo", "carries", "distanceTo", "hasTag", "seesAndroid", "name", "id", "x", "z", "remove"]);
export function problems() {
  const list = [];
  const used = new Set(S.mission.instances.map((i) => i.def));
  for (const [key, d] of Object.entries(S.mission.definitions)) {
    if (!used.has(key)) continue;
    const bad = syntaxOf(d.code);
    if (bad) list.push({ bad: true, def: key, line: bad.line, text: `${d.name}: ${bad.message}` });
    for (const u of factsOf(d.code).uses) if (!API.has(u.name) && !d.properties.some((p) => p.name === u.name)) list.push({ bad: true, def: key, line: u.line, text: `${d.name}: the code uses "self.${u.name}", but there is no such Property` });
    for (const m of d.code.matchAll(/self\.parts\.(\w+)/g)) if (S.partCheck && !d.parts.some((p) => p.name === m[1])) list.push({ bad: true, def: key, line: d.code.slice(0, m.index).split("\n").length, text: `${d.name}: there is no Part "${m[1]}"` });
  }
  for (const i of S.mission.instances) for (const p of defOf(i).properties) {
    if (!isRef(p)) continue;
    const v = [valueOf(i, p)].flat();
    if (v.some((id) => id && !inst(id))) list.push({ bad: true, id: i.id, text: `${i.name}: "${p.name}" refers to an object that no longer exists` });
    else if (!v.filter(Boolean).length) list.push({ id: i.id, text: `${i.name}: "${p.name}" is empty` });
  }
  for (const e of eventTable()) {
    if (e.game) continue;
    if (!e.to.length && S.mission.definitions[e.from[0].def].code !== S.mission.definitions[e.from[0].def].original) list.push({ def: e.from[0].def, line: e.from[0].line, text: `"${e.name}" is sent, but nobody listens` });
    if (!e.from.length) list.push({ def: e.to[0].def, line: e.to[0].line, text: `${inst(e.to[0].id).name} waits for "${e.name}", which nobody sends` });
  }
  const canSolve = S.mission.instances.some((i) => factsOf(defOf(i).code).solves && (!defOf(i).properties.some((p) => p.name === "solvesMission") || valueOf(i, { name: "solvesMission" })));
  if (!canSolve) list.push({ bad: true, text: "Nothing can solve this Mission. Add an Area and set \"solvesMission\"" });
  return list;
}

/** What the android can get onto: a rough answer from its heights and the gaps between things. */
export function reachable() {
  const a = S.mission.instances.find((i) => i.def === "android");
  const v = (name) => valueOf(a, defOf(a).properties.find((p) => p.name === name));
  const tops = S.mission.instances.flatMap((i) => boxesOf(i, defOf(i), (p) => p.walkable).map((b) => ({ b, id: i.id, h: b.y1, how: null })));
  const gap = (p, q) => Math.max(0, Math.hypot(p.x - q.x, p.z - q.z) - (Math.min(p.w, p.d) + Math.min(q.w, q.d)) / 2);
  for (let again = true; again; ) {
    again = false;
    for (const t of tops) {
      if (t.how) continue;
      const from = [{ h: 0, gap: 0 }, ...tops.filter((o) => o.how).map((o) => ({ h: o.h, gap: gap(o.b, t.b) }))];
      const can = (high, far) => from.some((f) => t.h - f.h <= high + 0.01 && f.gap <= far);
      t.how = t.b.ramp ? "walk up" : can(0.25, 0.1) ? "walk up" : can(v("jumpHeight"), 2) ? "jump" : can(v("climbHeight"), 0.75) ? "climb" : null;
      if (t.how) again = true;
    }
  }
  return tops;
}

// ---- Object Definitions
export function copyDefinition(id) {
  return change(`Own definition for ${inst(id).name}`, (m) => {
    const i = m.instances.find((x) => x.id === id);
    let key = i.def, n = 2;
    while (m.definitions[key]) key = `${i.def}-v${n++}`;
    const { origin: _, original: __, ...d } = structuredClone(m.definitions[i.def]);
    m.definitions[key] = { ...d, name: `${d.name} (copy)`, group: "My own" };
    i.def = key;
    return key;
  });
}
export const newer = (d) => (d.origin && READY[d.origin].version > d.version ? READY[d.origin] : null);
export function takeNewer(key, beside) {
  const d = S.mission.definitions[key];
  return change(beside ? `Add the new ${d.name} beside mine` : `New version of ${d.name}`, (m) => {
    if (!beside) return void (m.definitions[key] = bring(d.origin));
    m.definitions[`${key}-new`] = { ...bring(d.origin), name: `${d.name} 2` };
    m.definitions[key].version = READY[d.origin].version;
  });
}
export function diff(a, b) {
  const x = a.split("\n"), y = b.split("\n");
  const t = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let k = y.length - 1; k >= 0; k--) t[i][k] = x[i] === y[k] ? t[i + 1][k + 1] + 1 : Math.max(t[i + 1][k], t[i][k + 1]);
  const out = [];
  for (let i = 0, k = 0; i < x.length || k < y.length; ) {
    if (i < x.length && k < y.length && x[i] === y[k]) { out.push([" ", x[i++]]); k++; }
    else if (k >= y.length || (i < x.length && t[i + 1][k] >= t[i][k + 1])) out.push(["-", x[i++]]);
    else out.push(["+", y[k++]]);
  }
  return out;
}
export const suggestedBox = (model) => { const [w, h, d] = MODELS[model].size; return [0, h / 2, 0, w, h, d]; };

// ---- Files
export const toText = (m) => JSON.stringify(m, null, 2);
/** The Mission in a file, or the mistake with its line. */
export function fromText(text) {
  const lineOf = (needle) => Math.max(1, text.slice(0, Math.max(0, text.indexOf(needle))).split("\n").length);
  let m;
  try { m = JSON.parse(text); } catch (e) {
    const at = Number(/position (\d+)/.exec(e.message)?.[1] ?? text.length);
    return { error: { line: text.slice(0, at).split("\n").length, message: `This is not valid JSON: ${e.message.replace(/ in JSON.*| at position.*/, "")}` } };
  }
  if (!m.instances || !m.definitions) return { error: { line: 1, message: "This is not a Mission file" } };
  if (m.format > 1) return { refused: "This file comes from a newer version of the game." };
  const ids = new Set();
  for (const i of m.instances) {
    if (!m.definitions[i.def]) return { error: { line: lineOf(`"id": "${i.id}"`), message: `"${i.id}" is made from the definition "${i.def}", which is missing in this file` } };
    if (ids.has(i.id)) return { error: { line: lineOf(`"id": "${i.id}"`), message: `Two objects have the id "${i.id}"` } };
    ids.add(i.id);
  }
  if (m.instances.filter((i) => i.def === "android").length !== 1) return { error: { line: lineOf('"instances"'), message: "A Mission needs exactly one android" } };
  if (m.size.x0 === undefined) m.size = { x0: -m.size.x / 2, z0: -m.size.z / 2, x1: m.size.x / 2, z1: m.size.z / 2 }; // an older file
  grow(m);
  return { mission: m };
}
export { clamp, groundAt, nearest, rad };
