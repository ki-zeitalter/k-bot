// PROTOTYPE for "What does the Mission Editor look like?" (#164). Throwaway.
// Three variants of one editor, ?variant=A to C: panels around the scene, everything in the scene, plan and text.
import { FLOORS, MODELS, READY, SOUNDS, makeMission } from "./mission.js";
import { boxesOf, groundAt, nearest, outOf, partPlace, rad } from "./geometry.js";
import { createPlay, DT, EVENTS, floorAt } from "./play.js";
import { createPreview, createView, loadModels } from "./view.js";
import {
  add, begin, change, commit, copyDefinition, defOf, diff, duplicate, eventTable, factsOf, fromText, grow, inst, isRef, links, newer, problems, reachable, S,
  selected, snapped, solidBoxes, suggestedBox, syntaxOf, takeNewer, toText, travel, trim, usedBy, valueOf,
} from "./core.js";

const VARIANTS = { A: "Panels around the scene", B: "Everything in the scene", C: "Plan and text" };
let variant = new URLSearchParams(location.search).get("variant") ?? "A";
if (!VARIANTS[variant]) variant = "A";
const ui = { dock: "code", right: "object", book: "objects", windows: new Map(), group: "Devices", filter: "", logOnly: false, covers: [], drafts: [
  { title: "Warehouse at night", changed: "30 December, 21:14", unsaved: true, file: null }, { title: "First steps", changed: "28 December, 17:02", unsaved: false, file: "first-steps.json" }] };

/** h("button.main", { onclick }, "Text") */
function h(what, props, ...children) {
  const [tag, ...classes] = what.split(".");
  const e = document.createElement(tag || "div");
  e.className = classes.join(" ");
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === false) continue;
    if (k.startsWith("on") || k in e) { if (k !== "list") e[k] = v; else e.setAttribute(k, v); } else e.setAttribute(k, v);
  }
  e.append(...children.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return e;
}
const btn = (label, onclick, more = {}) => h(`button${more.cls ? `.${more.cls}` : ""}`, { onclick, title: more.title ?? "", disabled: more.disabled ?? false }, label);
const pick = (options, value, onchange, more) => { const s = h("select", { onchange: () => { onchange(s.value); s.blur(); }, ...more }, Object.entries(options).map(([v, t]) => h("option", { value: v }, t))); s.value = value; return s; };
const check = (label, checked, onchange) => h("label", { style: "display:inline-flex;gap:5px;align-items:center" }, h("input", { type: "checkbox", checked, onchange: (e) => { onchange(e.target.checked); e.target.blur(); paint(); } }), label);
const round = (v) => Math.round(v * 100) / 100;

// ---- Painting the page: everything is built anew, but never while the mouse is pressed
let dirty = true, pressed = false;
const paint = () => (dirty = true);
addEventListener("pointerdown", () => (pressed = true), true);
for (const e of ["pointerup", "pointercancel"]) addEventListener(e, () => setTimeout(() => (pressed = false)), true);

const canvas = h("canvas"), svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
const hint = h("div", { id: "hint" }), result = h("div", { id: "result", hidden: true });
const scene = h("div", { id: "scene" }, canvas, svg, hint, result);
let view, preview;
const pictures = new Map();
function picture(d) {
  const key = JSON.stringify(d.parts);
  if (!pictures.has(key)) { preview.draw(d, 108, 88, 30, d.invisible === "area"); pictures.set(key, preview.canvas.toDataURL()); }
  return pictures.get(key);
}
const sounds = {};
let playingSound = null;
function playSound(name) {
  if (!window.SOUNDS[name]) return;
  playingSound?.pause();
  playingSound = sounds[name] ??= new Audio(`data:audio/mpeg;base64,${window.SOUNDS[name]}`);
  playingSound.volume = 0.4;
  playingSound.currentTime = 0;
  playingSound.play().catch(() => {});
}

// ---- Dialogs
function dialog(title, body, buttons, more = {}) { ui.covers.push({ title, body, buttons, ...more }); drawCover(); }
function close() { ui.covers.pop(); drawCover(); paint(); }
function drawCover() {
  const c = document.querySelector("#cover"), top = ui.covers.at(-1);
  c.hidden = !top;
  if (!top) return;
  c.replaceChildren(h("div", { style: top.wide ? "width:min(1000px,94vw)" : "" }, h("h2", null, top.title), typeof top.body === "function" ? top.body() : top.body,
    h("div.row", { style: "margin-top:14px;justify-content:flex-end" }, top.buttons.map(([label, fn, cls]) => btn(label, () => { close(); fn?.(); paint(); }, { cls })))));
}

// ---- What the buttons do
function select(ids, more) { if (!more) S.sel = new Set(); for (const id of ids) more && S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); const one = selected()[0]; if (one && defOf(one).code) S.codeDef = one.def; if (ui.right !== "object") ui.right = "object"; paint(); }
function show(what) {
  if (variant === "A") { if (what === "definition") ui.right = "definition"; else ui.dock = what; }
  if (variant === "B" && !ui.windows.has(what)) ui.windows.set(what, null);
  if (variant === "C") ui.book = what === "code" ? "definition" : what;
  paint();
}
function toCode(def, line, text) { S.codeDef = def; S.mark = line ? { def, line, text } : null; show("code"); setTimeout(() => editors.get(def)?.reveal(line), 80); }
function goTo(id) { const i = inst(id); if (!i) return; select([id]); Object.assign(view.look, { x: i.x, z: i.z }); }
function remove(ids) {
  ids = ids.filter((id) => inst(id)?.def !== "android");
  if (!ids.length) return;
  const gone = new Set(ids), users = usedBy(gone);
  const go = () => { change(`Delete ${ids.length === 1 ? inst(ids[0]).name : `${ids.length} objects`}`, (m) => (m.instances = m.instances.filter((i) => !gone.has(i.id)))); S.sel = new Set(); paint(); };
  if (!users.length) return go();
  dialog("Other objects refer to this", h("div", null, h("p", null, "After deleting, these references lead nowhere:"), users.map(({ i, p }) => h("p", null, `${i.name}: ${p.label ?? p.name}`)), h("p.dim", null, "They stay in the Mission and appear under Problems until you choose something else.")), [["Cancel"], ["Delete", go, "stop"]]);
}
function setValue(ids, p, value) {
  change(`${inst(ids[0]).name}${ids.length > 1 ? ` and ${ids.length - 1} more` : ""}: ${p.name}`, (m) => { for (const i of m.instances) if (ids.includes(i.id)) i.values[p.name] = value; });
  paint();
}
function resetValue(id, p) { change(`${inst(id).name}: ${p.name} back to default`, (m) => delete m.instances.find((i) => i.id === id).values[p.name]); paint(); }
function setField(id, key, value) { if (Number.isNaN(value)) return paint(); change(`${inst(id).name}: ${key}`, (m) => (m.instances.find((i) => i.id === id)[key] = value)); paint(); }
function setTool(tool) { S.tool = tool; S.ghost = []; paint(); }
const download = (content, name) => h("a", { href: URL.createObjectURL(new Blob([content], { type: "application/json" })), download: name }).click();
function save() {
  download(toText(S.mission), S.file ?? "mission.json");
  S.file ??= "mission.json";
  S.unsaved = false;
  paint();
}
function take(mission, file) { S.mission = mission; Object.assign(S, { sel: new Set(), undo: [], redo: [], history: [], unsaved: false, file, log: [], mark: null, codeDef: Object.keys(mission.definitions).find((k) => mission.definitions[k].code) }); ui.covers = []; drawCover(); paint(); }
function openText(text, file) {
  const r = fromText(text);
  if (r.refused) return dialog("This file cannot be opened", h("p", null, r.refused), [["OK"]]);
  if (r.error) return textScreen(text, file, r.error);
  if (r.mission.id === S.mission.id && S.unsaved && toText(r.mission) !== toText(S.mission))
    return dialog("The file and your Draft differ", h("div", null, h("p", null, `"${r.mission.title}" has a Draft in this browser with changes that are not in the file.`),
      h("table", null, h("tr", null, h("th", null, ""), h("th", null, "Last changed"), h("th", null, "Objects"), h("th", null, "Definitions")), [["File", "31 December, 18:20", r.mission], ["Draft", "today, just now", S.mission]].map(([n, t, m]) => h("tr", null, h("td", null, n), h("td", null, t), h("td", null, m.instances.length), h("td", null, Object.keys(m.definitions).length))))),
      [["Cancel"], ["Keep both", () => { ui.drafts.unshift({ title: `${S.mission.title} (copy)`, changed: "just now", unsaved: true, file: null }); take(r.mission, file); }], ["Use the file", () => take(r.mission, file)], ["Continue the Draft", () => { ui.covers = []; drawCover(); }, "main"]]);
  take(r.mission, file);
}
function textScreen(text, file, error) {
  let now = text;
  const message = h("p.bad");
  const editor = makeEditor(() => now, (t) => { now = t; test(); });
  editor.element.style.height = "52vh";
  function test() { const r = fromText(now); message.textContent = r.error ? `Line ${r.error.line}: ${r.error.message}` : "The text is correct now."; message.className = r.error ? "bad" : "ok"; editor.mark(r.error ? { line: r.error.line, text: r.error.message } : null); return r; }
  test();
  dialog(`${file} is damaged`, h("div", null, h("p", null, "The game would refuse this file. You can correct it as text; nothing is repaired by itself."), message, editor.element), [["Cancel"], ["Save text as file", () => download(now, file)], ["Open Mission", () => openText(now, file), "main"]], { wide: true });
  setTimeout(() => editor.reveal(error.line), 50);
}
function chooseFile() { const i = h("input", { type: "file", accept: ".json", onchange: async () => i.files[0] && openText(await i.files[0].text(), i.files[0].name) }); i.click(); }
function startScreen() {
  const card = (title, text, state, actions) => h("div.card", null, h("div.grow", null, h("b", null, title), h("div.dim", null, text), state), actions);
  const state = (unsaved, file) => unsaved ? h("div.warn", null, file ? `● Changes that are not in ${file} yet` : "● Not in any file yet, only in this browser") : h("div.ok", null, `✓ Same as ${file}`);
  dialog("Mission Editor", () => h("div", null,
    h("div.row", null, btn("New Mission", () => dialog("New Mission", h("p", null, "Would start with an empty floor, an android and nothing else. Left out of this prototype."), [["OK"]]), { cls: "main" }), btn("Open file…", chooseFile)),
    h("h3", null, "Drafts in this browser"),
    card(S.mission.title, "changed today", state(S.unsaved, S.file), btn("Continue", close, { cls: "main" })),
    ui.drafts.map((d) => card(d.title, `changed ${d.changed}`, state(d.unsaved, d.file), btn("Continue", () => dialog(d.title, h("p", null, "This Draft is only here to show the list."), [["OK"]])))),
    h("h3", null, "Examples: the game's own Missions"),
    card("The locked hall", "Opens as a copy of its own, so the original stays as it is", null, btn("Open a copy", () => { const m = makeMission(); m.id = "copy"; m.title += " (copy)"; take(m, null); S.unsaved = true; })),
    h("h3", null, "Only in this prototype"),
    h("div.row", null, btn("Open a damaged file", () => openText(toText(makeMission()).replace('"format": 1,', '"format": 1,\n  "author" "me",'), "damaged.json")), btn("Open a file without one definition", () => { const m = makeMission(); delete m.definitions.siren; openText(toText(m), "incomplete.json"); }),
      btn("Open a file that differs from the Draft", () => { const m = makeMission(); m.instances.pop(); S.unsaved = true; openText(toText(m), "the-locked-hall.json"); }))), [["Close"]]);
}

// ---- Playing
const keys = new Set();
const once = {};
function play(from) {
  S.log = [];
  S.before = { look: { ...view.look }, sel: new Set(S.sel), from };
  S.play = createPlay(structuredClone(S.mission), { from, onLog: (e) => { S.log.push(e); if (S.log.length > 600) S.log.shift(); paint(); }, onSound: playSound });
  Object.assign(view.look, { yaw: 45, pitch: 35.26, height: 13 });
  S.paused = false;
  setTool({ type: "select" });
  show("log");
}
function stop() { if (!S.play) return; Object.assign(view.look, S.before.look); S.sel = S.before.sel; S.play = null; S.steps = null; document.querySelector("#result").hidden = true; paint(); }
function restart() { const { look, sel, from } = S.before; play(from); S.before.look = look; S.before.sel = sel; }
let busy = false, owed = 0;
async function advance(seconds) {
  if (busy || !S.play) return;
  busy = true;
  owed = Math.min(0.1, owed + (S.paused ? 0 : seconds));
  const run = S.play;
  while ((owed >= DT || S.oneStep) && run === S.play) {
    const x = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0), z = (keys.has("KeyS") ? 1 : 0) - (keys.has("KeyW") ? 1 : 0);
    const a = rad(view.look.yaw);
    await run.step({ x: x * Math.cos(a) + z * Math.sin(a), z: z * Math.cos(a) - x * Math.sin(a), run: keys.has("ShiftLeft"), jump: once.Space, crouch: once.KeyC, use: once.KeyE });
    once.Space = once.KeyC = once.KeyE = false;
    if (S.oneStep) { S.oneStep = false; paint(); } else owed -= DT;
  }
  busy = false;
}

// ---- The code editor
const editors = new Map();
const escape = (t) => t.replace(/[&<]/g, (c) => (c === "&" ? "&amp;" : "&lt;"));
const colour = (line) => escape(line).replace(/(\/\/.*)|("[^"]*"|'[^']*')|\b(async|await|function|while|for|of|if|else|const|let|return|true|false|null)\b|\b(self|on|send|action|wait|behave|refuse|find|log|mission)\b(?=[.(])|\b([A-Z][A-Z_]{3,})\b|\b(\d+\.?\d*)\b/g, (m, c, s, k, a, e) => `<span class="${c ? "c" : s ? "s" : k ? "k" : a ? "a" : e ? "e" : "n"}">${m}</span>`);
function makeEditor(get, set) {
  const pre = h("pre"), area = h("textarea", { spellcheck: false });
  const element = h("div.code", null, h("div.inner", null, pre, area));
  let marked = null;
  const draw = () => (pre.innerHTML = area.value.split("\n").map((l, i) => `<div data-n="${i + 1}"${marked?.line === i + 1 ? ` class="marked" data-text="${escape(marked.text ?? "").replaceAll('"', "&quot;")}"` : ""}>${colour(l) || " "}</div>`).join(""));
  area.oninput = () => { set(area.value); draw(); };
  area.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Tab") { e.preventDefault(); area.setRangeText("  ", area.selectionStart, area.selectionEnd, "end"); area.oninput(); } if (e.key === "Escape") area.blur(); };
  return { element, area, draw, sync() { if (area.value !== get()) area.value = get(); draw(); }, mark(m) { marked = m; this.sync(); }, reveal(line) { if (line) element.scrollTop = Math.max(0, line * 19 - 90); }, insert(t) { area.focus(); area.setRangeText(t, area.selectionStart, area.selectionEnd, "end"); area.oninput(); } };
}
let typing;
function codeOf(key) {
  if (!editors.has(key)) {
    const e = makeEditor(() => S.mission.definitions[key]?.code ?? "", (text) => { S.mission.definitions[key].code = text; S.unsaved = true; if (S.mark?.def === key) S.mark = null; clearTimeout(typing); typing = setTimeout(paint, 500); });
    let start;
    e.area.onfocus = () => { if (S.play) return; if (start === undefined) { begin(); start = S.mission.definitions[key].code; } };
    e.area.onblur = () => { const s = start; if (!document.contains(e.area)) return; start = undefined; if (s !== undefined && s !== S.mission.definitions[key]?.code) { commit(`Code of ${S.mission.definitions[key].name}`); paint(); } };
    editors.set(key, e);
  }
  const e = editors.get(key), bad = syntaxOf(S.mission.definitions[key].code);
  e.area.readOnly = Boolean(S.play);
  e.mark(S.mark?.def === key ? S.mark : bad ? { line: bad.line, text: bad.message } : null);
  return e;
}
function codePanel(key = S.codeDef, withPick = true) {
  const d = S.mission.definitions[key];
  if (!d) return h("p.dim", null, "Choose an object with code.");
  const e = codeOf(key);
  const users = S.mission.instances.filter((i) => i.def === key).length;
  const words = [...d.properties.map((p) => `self.${p.name}`), ...d.parts.map((p) => `self.parts.${p.name}`)];
  const events = eventTable().map((x) => x.name), constant = Object.fromEntries(Object.entries(EVENTS).map(([k, v]) => [v, k]));
  return h("div.codebox", null,
    h("div.row", null, withPick && pick(Object.fromEntries(Object.entries(S.mission.definitions).map(([k, x]) => [k, x.name])), key, (v) => { S.codeDef = v; S.mark = null; paint(); }, { ariaLabel: "Object Definition" }),
      h("span.dim", null, `Runs for ${users} object${users === 1 ? "" : "s"}`), S.play && h("span.warn", null, "Read only while playing"),
      withPick && btn("Parts and Properties", () => show("definition")), pick({ "": "Insert…", ...Object.fromEntries(words.map((w) => [w, w])), "await wait(1);": "await wait(…)", 'send("…");': "send(…)", "behave(…);": "behave(…)", ...Object.fromEntries(events.map((n) => [`on(${constant[n] ?? `"${n}"`}, ({ sender }) => {\n  \n});\n`, `when "${n}"`])) }, "", (v) => v && e.insert(v), { ariaLabel: "Insert", style: "max-width:150px" })),
    e.element);
}

// ---- Panels
const kinds = { number: "Number", text: "Text", "yes/no": "Yes/no", choice: "Choice", colour: "Colour", Asset: "Asset", reference: "One object", references: "Several objects" };
function valueInput(p, value, set, key) {
  if (p.type === "yes/no") return h("input", { type: "checkbox", checked: value, style: "justify-self:start", onchange: (e) => set(e.target.checked) });
  if (p.type === "colour") return h("input", { type: "color", value: value ?? "#ffffff", onchange: (e) => set(e.target.value) });
  if (p.type === "Asset") return pick({ "": "none", ...SOUNDS }, value ?? "", set);
  return h("input", { value: value ?? "", type: p.type === "number" ? "number" : "text", step: "any", "data-k": key, onchange: (e) => set(p.type === "number" ? Number(e.target.value) : e.target.value) });
}
function refInput(i, p) {
  const v = valueOf(i, p), picking = S.tool.type === "pick" && S.tool.id === i.id && S.tool.prop === p.name;
  const multi = p.type === "references", ids = [v].flat().filter(Boolean);
  const chip = (id, n) => h("span.chip", { onmouseenter: () => (S.hoverId = id), onmouseleave: () => (S.hoverId = null) }, multi && h("span.dim", null, n + 1), inst(id) ? btn(inst(id).name, () => goTo(id)) : h("span.bad", null, "deleted object"),
    multi && n > 0 && btn("↑", () => { const list = [...ids]; [list[n - 1], list[n]] = [list[n], list[n - 1]]; setValue([i.id], p, list); }, { title: "Earlier" }), btn("✕", () => setValue([i.id], p, multi ? ids.filter((_, k) => k !== n) : null), { title: "Remove" }));
  return h("div", null, ids.map(chip), !ids.length && h("span.dim", null, multi ? "none yet " : "nothing chosen "), btn(picking ? "Done" : multi ? "Add by clicking" : "Choose in the scene", () => setTool(picking ? { type: "select" } : { type: "pick", id: i.id, prop: p.name, multi }), { cls: picking ? "on" : "" }));
}
function propertyFields(i, wanted = () => true) {
  return defOf(i).properties.filter(wanted).map((p) => {
    const changed = p.name in i.values;
    return h(`div.field${changed ? ".changed" : ""}`, { title: changed ? `Changed here. Default: ${JSON.stringify(p.default)}` : "Default of the Object Definition" }, h("label", null, p.label ?? p.name, p.unit ? h("span.dim", null, ` ${p.unit}`) : ""),
      isRef(p) ? refInput(i, p) : valueInput(p, valueOf(i, p), (v) => setValue([i.id], p, v), `${i.id}.${p.name}`), changed ? btn("↺", () => resetValue(i.id, p), { cls: "reset", title: `Back to the default (${JSON.stringify(p.default)})` }) : h("span"));
  });
}
function runtimePanel() {
  const o = S.play.byId([...S.sel][0]);
  if (!o) return h("div", null, h("p.warn", null, "The Mission is running on a copy. Nothing can be edited until you stop."), h("p.dim", null, "Click an object to see its current values and what its code is busy with."));
  const d = defOf(o);
  const nameOf = (v) => [v].flat().map((x) => inst(x)?.name ?? JSON.stringify(x)).join(", ");
  return h("div", null, h("h3", null, "Now, while playing"), h("p", null, h("b", null, o.name), h("span.dim", null, ` ${d.name}`)),
    o.off && h("p.bad", null, "Its code is switched off after an endless loop. Whoever waits for it waits forever."),
    h("table", null, [["Busy with", d.code ? S.play.busyWith(o) : "has no code"], ["Place", `${round(o.x)} / ${round(o.z)}, height ${round(o.y)}`], ...(d.watcher ? [["Sees the android", o.sees ? "yes" : "no"], ["Noticing", o.state]] : []), ...(d.actions ?? []).map((a) => [`Action "${a.name}"`, o.available[a.name] === false ? "not available" : "available"]), ...Object.entries(o.moved).map(([n, m]) => [`Part "${n}"`, `moved ${round(m.x)}, turned ${round(m.turn)}°`]),
      ...d.properties.map((p) => [p.label ?? p.name, nameOf(o.values[p.name]) || "nothing"])].map(([k, v]) => h("tr", null, h("td.dim", null, k), h("td", null, String(v))))),
    d.code && h("p", { style: "margin-top:8px" }, btn("Show its code", () => toCode(o.def))));
}
function inspector(short) {
  if (S.play) return runtimePanel();
  const list = selected();
  if (!list.length) return missionPanel();
  if (list.length > 1) return h("div", null, h("h3", null, `${list.length} objects`), h("p.dim", null, [...new Set(list.map((i) => defOf(i).name))].join(", ")),
    h("div.row", null, btn("Copy", () => select(duplicate([...S.sel]))), btn("Turn", () => turnSelected(1)), btn("Delete", () => remove([...S.sel]))),
    new Set(list.map((i) => i.def)).size === 1 && defOf(list[0]).properties.filter((p) => !isRef(p)).map((p) => { const same = list.every((i) => valueOf(i, p) === valueOf(list[0], p)); return h("div.field", null, h("label", null, p.label ?? p.name), valueInput(p, same ? valueOf(list[0], p) : "", (v) => setValue([...S.sel], p, v)), same ? "" : h("span.dim", null, "differ")); }));
  const i = list[0], d = defOf(i), count = S.mission.instances.filter((x) => x.def === i.def).length;
  const number = (key, label, step) => h("div.field", null, h("label", null, label), h("input", { type: "number", step, value: round(i[key]), "data-k": `${i.id}.${key}`, onchange: (e) => setField(i.id, key, Number(e.target.value)) }), h("span"));
  const mine = problems().filter((p) => p.id === i.id || p.def === i.def);
  const facts = factsOf(d.code);
  return h("div", null,
    h("div.row", null, h("input.grow", { value: i.name, "data-k": `${i.id}.name`, style: "font-weight:600", onchange: (e) => setField(i.id, "name", e.target.value) })),
    h("p.dim", { style: "margin:6px 0" }, `${d.name}, ${count === 1 ? "the only one" : `one of ${count}`}`, newer(d) ? h("span.warn", null, " · newer version available") : ""),
    mine.map((p) => h(p.bad ? "p.bad" : "p.warn", null, `⚠ ${p.text} `, p.line && btn(`line ${p.line}`, () => toCode(p.def, p.line, p.text), { cls: "link" }))),
    h("div.row", null, !d.game && btn("Parts and Properties", () => { S.codeDef = i.def; show("definition"); }), !d.game && btn(d.code ? "Code" : "Write code", () => toCode(i.def)),
      count > 1 && !d.game && btn("Make its own kind", () => { S.codeDef = copyDefinition(i.id); show("definition"); }, { title: "Copies the Object Definition for this object alone, for example for different code" })),
    d.properties.some((p) => !p.builtin) && h("h3", null, "Properties"), propertyFields(i, (p) => !p.builtin),
    d.properties.some((p) => p.builtin) && h("h3", null, d.game ? "What the android can do in this Mission" : "Built-in Properties"), propertyFields(i, (p) => p.builtin),
    d.game && h("p", null, check("Show what it can get onto", S.reach, (v) => (S.reach = v))),
    h("h3", null, "Place"), number("x", "Across (x)", S.snap || 0.1), number("z", "Down (z)", S.snap || 0.1), number("y", "Height", 0.25), number("turn", "Turned by °", S.angle),
    !short && h("div.field", null, h("label", null, "Tags"), h("input", { value: i.tags.join(", "), placeholder: "none", onchange: (e) => setField(i.id, "tags", e.target.value.split(",").map((t) => t.trim()).filter(Boolean)) }), h("span")),
    (facts.sends.length || facts.hears.length) ? h("div", null, h("h3", null, "Events, read from the code"), eventLines(i)) : null,
    !d.game && h("div.row", { style: "margin-top:10px" }, btn("Copy", () => select(duplicate([i.id])), { title: "Ctrl+D" }), btn("Delete", () => remove([i.id]), { title: "Delete" })));
}
function eventLines(i) {
  return eventTable().flatMap((e) => {
    const out = e.from.some((x) => x.id === i.id), into = e.to.some((x) => x.id === i.id);
    if (!out && !into) return [];
    const others = [...new Set((out ? e.to : e.from).filter((x) => x.id !== i.id && !x.own).map((x) => inst(x.id)?.name ?? "the game"))];
    return h("div", { onmouseenter: () => (S.hoverEvent = e.name), onmouseleave: () => (S.hoverEvent = null) }, h("span.dim", null, out ? "sends " : "hears "), h("b", null, e.name), h("span.dim", null, others.length ? `${out ? " → " : " ← "}${others.join(", ")}` : ""));
  });
}
function missionPanel() {
  const m = S.mission, l = m.light;
  const set = (label, fn) => (e) => { const v = e.target?.type === "number" || e.target?.type === "range" ? Number(e.target.value) : e.target.value; change(`Mission: ${label}`, (x) => fn(x, v)); paint(); };
  const row = (label, input) => h("div.field", null, h("label", null, label), input, h("span"));
  return h("div", null, h("h3", null, "Mission"), row("Title", h("input", { value: m.title, onchange: set("title", (x, v) => (x.title = v)) })), row("Author", h("input", { value: m.author, placeholder: "shown to players", onchange: set("author", (x, v) => (x.author = v)) })),
    h("label.dim", null, "Description"), h("textarea.text", { rows: 2, style: "width:100%", value: m.description, onchange: set("description", (x, v) => (x.description = v)) }), h("label.dim", null, "Goal, shown to the player"), h("textarea.text", { rows: 2, style: "width:100%", value: m.goal, onchange: set("goal", (x, v) => (x.goal = v)) }),
    h("div.field", null, h("label", null, "Background sound"), pick({ "": "none", ...SOUNDS }, m.sound ?? "", (v) => { change("Mission: background sound", (x) => (x.sound = v)); paint(); }), btn("▶", () => playSound(m.sound), { title: "Listen" })),
    row("Basic floor", pick(Object.fromEntries(Object.entries(FLOORS).map(([k, f]) => [k, f.title])), m.floor.basic, (v) => { change("Mission: basic floor", (x) => (x.floor.basic = v)); paint(); })),
    h("p", null, `Size: ${m.size.x1 - m.size.x0} × ${m.size.z1 - m.size.z0} m. It grows when you build or paint beyond the edge. `, btn("Cut off empty edges", () => { trim(); paint(); })),
    h("h3", null, "Basic light"), h("p", null, check("Show the light of the game while editing", S.gameLight, (v) => (S.gameLight = v))),
    row("Surroundings", h("span.row", null, h("input", { type: "range", min: 0, max: 2, step: 0.1, value: l.ambient, style: "width:100px", onchange: set("light", (x, v) => (x.light.ambient = v)) }), h("input", { type: "color", value: l.ambientColour, onchange: set("light", (x, v) => (x.light.ambientColour = v)) }))),
    row("Main light", h("span.row", null, h("input", { type: "range", min: 0, max: 5, step: 0.1, value: l.main, style: "width:100px", onchange: set("light", (x, v) => (x.light.main = v)) }), h("input", { type: "color", value: l.mainColour, onchange: set("light", (x, v) => (x.light.mainColour = v)) }))),
    row("Direction °", h("input", { type: "range", min: 0, max: 360, step: 15, value: l.angle, onchange: set("light", (x, v) => (x.light.angle = v)) })));
}
function outline() {
  const groups = {}, bad = new Set(problems().flatMap((p) => (p.id ? [p.id] : p.def ? S.mission.instances.filter((i) => i.def === p.def).map((i) => i.id) : [])));
  for (const i of S.mission.instances) if (i.name.toLowerCase().includes(ui.filter)) (groups[defOf(i).group ?? "My own"] ??= []).push(i);
  return h("div.tree", null, h("h3", null, "Objects"), h("input", { value: ui.filter, placeholder: "Search", "data-k": "filter", style: "width:100%;margin-bottom:6px", oninput: (e) => { ui.filter = e.target.value.toLowerCase(); paint(); } }),
    Object.entries(groups).sort(([a], [b]) => (a === "Building") - (b === "Building")).map(([g, list]) => h("details", { open: g !== "Building" || Boolean(ui.filter) || ui.open === g, ontoggle: (e) => { if (g === "Building") ui.open = e.target.open ? g : null; } }, h("summary.dim", null, `${g} (${list.length})`),
      list.map((i) => h(`button${S.sel.has(i.id) ? ".on" : ""}`, { onclick: (e) => select([i.id], e.shiftKey), ondblclick: () => goTo(i.id) }, i.name, bad.has(i.id) && h("span.warn", null, "⚠"))))));
}
function thing(key) {
  const d = S.mission.definitions[key];
  return h(`button.thing${S.tool.def === key ? ".on" : ""}`, { onclick: () => setTool(S.tool.def === key ? { type: "select" } : { type: "place", def: key, turn: 0 }), title: d.row ? "Hold and drag for a row" : "Click to place", disabled: Boolean(S.play) }, h("img", { src: picture(d), alt: "" }), d.name, newer(d) && h("span.warn", null, "newer version"));
}
const floorThing = (key) => h(`button.thing${S.tool.floor === key ? ".on" : ""}`, { onclick: () => setTool(S.tool.floor === key ? { type: "select" } : { type: "paint", floor: key, turn: 0 }), disabled: Boolean(S.play) }, h("i", { style: `background:${key === "erase" ? "none;border:1px dashed #fff6" : FLOORS[key].colour}` }), key === "erase" ? "Back to basic" : FLOORS[key].title);
const groupsOf = () => { const g = {}; for (const [k, d] of Object.entries(S.mission.definitions)) if (!d.game) (g[d.group] ??= []).push(k); return g; };
const newDefinition = () => { const key = change("New Object Definition", (m) => { let n = 1; while (m.definitions[`own-${n}`]) n++; m.definitions[`own-${n}`] = { name: `My object ${n}`, group: "My own", version: 1, parts: [{ name: "body", model: "supply-crate", at: [0, 0, 0], blocks: true, blocksView: true, walkable: false, boxes: [suggestedBox("supply-crate")] }], properties: [], code: "" }; return `own-${n}`; }); S.codeDef = key; show("definition"); };
function catalog() {
  return h("div", null, Object.entries(groupsOf()).map(([g, list]) => [h("h3", null, g), h("div.things", null, list.map(thing))]), h("p", { style: "margin-top:8px" }, btn("+ New Object Definition", newDefinition)), h("h3", null, "Floor"), h("div.things", null, [...Object.keys(FLOORS), "erase"].map(floorThing)));
}
function catalogBar() {
  const groups = groupsOf();
  return h("div", null, h("div.row", { style: "margin-bottom:6px;justify-content:center" }, [...Object.keys(groups), "Floor"].map((g) => btn(g, () => { ui.group = g; paint(); }, { cls: ui.group === g ? "on" : "" })), btn("+ New", newDefinition, { title: "New Object Definition" })),
    h("div.things.flat", null, ui.group === "Floor" ? [...Object.keys(FLOORS), "erase"].map(floorThing) : (groups[ui.group] ?? []).map(thing)));
}
let turning = 30;
function definitionPanel(key = S.codeDef, withCode) {
  const d = S.mission.definitions[key];
  if (!d) return h("p.dim", null, "Choose an object.");
  if (d.game) return h("p.dim", null, "The android's definition belongs to the game. Change its values on the android itself.");
  const users = S.mission.instances.filter((i) => i.def === key), next = newer(d), locked = Boolean(S.play);
  const edit = (label, fn) => { change(`${d.name}: ${label}`, (m) => fn(m.definitions[key], m)); paint(); };
  const small = h("canvas", { width: 300, height: 170, style: "width:100%;height:170px;background:#0b1016;border-radius:6px;cursor:ew-resize", title: "Drag to turn" });
  const drawSmall = () => { preview.draw(d, 600, 340, turning, true); Object.assign(small, { width: 600, height: 340 }); small.getContext("2d").drawImage(preview.canvas, 0, 0); };
  small.onpointerdown = (e) => { small.setPointerCapture(e.pointerId); small.onpointermove = (m) => { turning -= m.movementX; drawSmall(); }; small.onpointerup = () => (small.onpointermove = null); };
  drawSmall();
  const banner = next && h("div.banner", null, h("b", null, `The game has a newer version (${next.version}). `), next.news, h("br"), d.code === d.original ? "You have not changed your copy. " : h("span.warn", null, "You have changed your copy. "),
    h("div.row", { style: "margin-top:6px" }, btn("Compare", () => dialog(`${d.name}: yours and the new version`, h("div.diff", null, diff(d.code, next.code).map(([s, t]) => h(`div${s === "+" ? ".plus" : s === "-" ? ".minus" : ""}`, null, `${s} ${t}`))), [["Close"]], { wide: true })),
      btn(d.code === d.original ? "Update" : "Replace mine", () => { takeNewer(key); paint(); }, { cls: d.code === d.original ? "main" : "" }), d.code !== d.original && btn("Add beside mine", () => { takeNewer(key, true); paint(); }), btn("Not now", () => edit("keep this version", (x) => (x.version = next.version)))));
  const parts = d.parts.map((p, n) => { const e = (fn, label = `Part ${p.name}`) => edit(label, (x) => fn(x.parts[n])); return h("div", { style: "border:1px solid var(--line);border-radius:6px;padding:6px 8px;margin:5px 0" },
    h("div.row", null, h("input", { value: p.name, style: "width:90px", ariaLabel: "Name of the Part", onchange: (v) => e((x) => (x.name = v.target.value)) }), pick({ "": "no model", ...Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, m.title])) }, p.model ?? "", (v) => e((x) => { x.model = v || null; if (v) x.boxes = [suggestedBox(v)]; }), { style: "flex:1;min-width:90px", ariaLabel: "Model" }), d.parts.length > 1 && btn("✕", () => edit("remove a Part", (x) => x.parts.splice(n, 1)), { title: "Remove this Part" })),
    h("div.row", { style: "margin:5px 0" }, h("span.dim", null, "at"), [0, 1, 2].map((a) => h("input", { type: "number", step: 0.05, value: p.at[a], style: "width:62px", ariaLabel: "xyz"[a], onchange: (v) => e((x) => (x.at[a] = Number(v.target.value))) }))),
    h("div.row", null, check("blocks", p.blocks, (v) => e((x) => (x.blocks = v))), check("blocks the view", p.blocksView, (v) => e((x) => (x.blocksView = v))), check("walkable", p.walkable, (v) => e((x) => (x.walkable = v)))),
    p.boxes.map((b, k) => h("div.row", { style: "margin-top:4px" }, h("span.warn", null, "box"), [3, 4, 5].map((a) => h("input", { type: "number", step: 0.05, value: round(b[a]), style: "width:58px", ariaLabel: ["width", "height", "depth"][a - 3], onchange: (v) => e((x) => (x.boxes[k][a] = Number(v.target.value))) })), btn("✕", () => e((x) => x.boxes.splice(k, 1)), { title: "Remove this box" }))),
    h("div.row", { style: "margin-top:4px" }, btn("+ Box", () => e((x) => x.boxes.push([0, 0.5, 0, 1, 1, 1]))), p.model && btn("Box around the model", () => e((x) => (x.boxes = [suggestedBox(x.model)]))))); });
  const rename = (p, name) => { if (!name || d.properties.some((q) => q.name === name)) return paint(); const old = p.name; edit(`rename "${old}" to "${name}"`, (x, m) => { x.properties.find((q) => q.name === old).name = name; for (const i of m.instances) if (i.def === key && old in i.values) { i.values[name] = i.values[old]; delete i.values[old]; } });
    const uses = factsOf(d.code).uses.filter((u) => u.name === old); if (uses.length) dialog(`"${old}" is now called "${name}"`, h("div", null, h("p", null, `Values set on objects have moved along. The code still uses the old name:`), uses.map((u) => h("p", null, btn(`line ${u.line}: ${S.mission.definitions[key].code.split("\n")[u.line - 1].trim()}`, () => { close(); toCode(key, u.line, `"${old}" is now "${name}"`); }, { cls: "link" })))), [["Leave it"], ["Change it in the code, too", () => edit(`"${old}" in the code`, (x) => (x.code = x.code.replace(new RegExp(`\\bself\\.${old}\\b`, "g"), `self.${name}`))), "main"]]); };
  const withValue = (p) => users.filter((i) => p.name in i.values).length;
  const sure = (n, text, go) => (n ? dialog("Values will be lost", h("p", null, text), [["Cancel"], ["Go on", go, "stop"]]) : go());
  const props = d.properties.map((p) => h("div.row", { style: "margin:4px 0" }, p.builtin ? [h("span.grow", null, p.label), h("span.dim", null, "built-in")] : [h("input", { value: p.name, style: "width:100px", ariaLabel: "Name of the Property", onchange: (e) => rename(p, e.target.value.trim()) }),
    pick(kinds, p.type, (type) => sure(withValue(p), `${withValue(p)} objects have a value that may not fit the new type. Those go back to the default.`, () => edit(`type of "${p.name}"`, (x, m) => { const q = x.properties.find((y) => y.name === p.name); Object.assign(q, { type, default: { number: 0, text: "", "yes/no": false, references: [], colour: "#ffffff" }[type] ?? null }); for (const i of m.instances) if (i.def === key) delete i.values[p.name]; })), { style: "width:105px", ariaLabel: "Type" })],
    isRef(p) ? h("span.dim.grow", null, "chosen per object") : h("span.grow", null, valueInput(p, p.default, (v) => edit(`default of "${p.name}"`, (x) => (x.properties.find((q) => q.name === p.name).default = v)))), !p.builtin && btn("✕", () => sure(withValue(p), `${withValue(p)} objects have their own value for "${p.name}". These values are deleted.`, () => edit(`remove "${p.name}"`, (x, m) => { x.properties = x.properties.filter((q) => q.name !== p.name); for (const i of m.instances) if (i.def === key) delete i.values[p.name]; })), { title: "Remove this Property" })));
  const form = h("div", null, h("div.row", null, h("input.grow", { value: d.name, style: "font-weight:600", onchange: (e) => edit("name", (x) => (x.name = e.target.value)) }), h("span.dim", null, `${users.length} in this Mission`)), h("p.warn", { style: "margin:6px 0" }, users.length > 1 ? `Changes apply to all ${users.length}.` : ""), banner, small,
    h("h3", null, "Parts"), parts, btn("+ Part", () => edit("new Part", (x) => x.parts.push({ name: `part${x.parts.length + 1}`, model: "lamp", at: [0, 1, 0], blocks: false, blocksView: false, walkable: false, boxes: [] }))), h("h3", null, "Properties"), props, btn("+ Property", () => edit("new Property", (x) => { let n = 1; while (x.properties.some((p) => p.name === `value${n}`)) n++; x.properties.push({ name: `value${n}`, type: "number", default: 1 }); })));
  if (locked) form.querySelectorAll("input,select,button").forEach((e) => (e.disabled = true));
  return withCode ? h("div.two", { style: "height:100%" }, form, codePanel(key, false)) : h("div", null, form, h("p", { style: "margin-top:12px" }, btn("Open the code", () => toCode(key))));
}
function logPanel() {
  const only = ui.logOnly && S.sel.size ? S.log.filter((e) => S.sel.has(e.id) || e.heard?.some((id) => S.sel.has(id))) : S.log;
  const name = (id) => (inst(id) ? btn(inst(id).name, () => select([id]), { cls: "link" }) : "The game");
  return h("div", null, h("div.row", { style: "margin-bottom:6px" }, check("Only the selected object", ui.logOnly, (v) => (ui.logOnly = v)), h("span.dim", null, S.play ? "Newest first" : S.log.length ? "From the last run" : "Empty until you press Play")),
    h("div.log", null, only.slice(-120).reverse().map((e) => h(e.kind === "error" ? "div.error" : "div", null, h("span.dim", null, `${e.time.toFixed(1)} s`), h("span", null, name(e.id), " ",
      e.kind === "event" ? [h("b", { onmouseenter: () => (S.hoverEvent = e.name), onmouseleave: () => (S.hoverEvent = null) }, e.name), e.text ? ` (${e.text})` : "", h("span.dim", null, " → "), e.heard.length ? e.heard.map((id, n) => [n ? ", " : "", name(id)]) : h("span.dim", null, "nobody listened")]
        : e.kind === "error" ? [h("span.bad", null, e.text), " ", e.line && btn(`line ${e.line}`, () => toCode(e.def, e.line, e.text), { cls: "link" })] : h("span", null, `“${e.text}”`))))));
}
function eventsPanel() {
  const names = (list) => { const ids = [...new Set(list.map((x) => x.id))]; return ids.map((id, n) => [n ? ", " : "", id ? btn(inst(id).name, () => goTo(id), { cls: "link" }) : "the game"]); };
  return h("div", null, h("p.dim", null, "Read from the code of all objects. Point at a line to see it in the scene. A receiver may still ignore an event, for example because it only reacts to its own button."),
    h("table", null, h("tr", null, h("th", null, "Event"), h("th", null, "Sent by"), h("th", null, "Heard by")), eventTable().map((e) => h("tr.pickable", { onmouseenter: () => (S.hoverEvent = e.name), onmouseleave: () => (S.hoverEvent = null) }, h("td", null, h("b", null, e.name), e.game && h("span.dim", null, " game")), h("td", null, e.from.length ? names(e.from) : h("span.warn", null, "nobody")), h("td", null, e.to.length ? names(e.to) : h("span.dim", null, "nobody"))))));
}
function problemsPanel() {
  const list = problems();
  return h("div", null, h("p", null, check("Also check the names of Parts in code (finds the mistake before playing)", S.partCheck, (v) => (S.partCheck = v))), list.length ? list.map((p) => h(p.bad ? "p.bad" : "p.warn", null, p.bad ? "✕ " : "⚠ ", p.text, " ", p.line ? btn(`line ${p.line}`, () => toCode(p.def, p.line, p.text), { cls: "link" }) : p.id ? btn("show", () => goTo(p.id), { cls: "link" }) : "")) : h("p.ok", null, "No problems found."));
}
// A scripted stand-in: it proposes changes made of the same steps that a person has.
const WISHES = {
  "Add a second guard that walks the other way": { text: "I would copy the Hall guard and turn its route around.", steps: ['copy("Hall guard")', 'set("Hall guard 2", "route", [Patrol 3, Patrol 2, Patrol 1])'], run: (m) => { const g = m.instances.find((i) => i.def === "guard"); const id = add(m, "guard", { x: 4, z: 3.5, name: "Hall guard 2", values: { ...g.values, route: [...(g.values.route ?? [])].reverse() } }); return [id]; } },
  "Make the camera harder to pass": { text: "A wider swivel and a longer range. Crouching behind the low wall still helps.", steps: ['set("Yard camera", "swivel", 50)', 'set("Yard camera", "viewRange", 11)'], run: (m) => { const c = m.instances.find((i) => i.def === "camera"); Object.assign(c.values, { swivel: 50, viewRange: 11 }); return [c.id]; } },
  "Why does the warning light stay dark?": { text: 'Its code asks for a Part "lmap", but the Part is called "lamp". I would correct line 5.', steps: ['changeCode("Warning light", line 5)'], run: (m) => { m.definitions.warning.code = m.definitions.warning.code.replace("lmap", "lamp"); return m.instances.filter((i) => i.def === "warning").map((i) => i.id); } },
};
function assistantPanel() {
  const p = S.proposal;
  return h("div", null, h("p.dim", null, "A scripted stand-in for an AI, to try out where it fits. It uses the same steps as you, proposes them first, and each proposal is one step to undo."),
    Object.keys(WISHES).map((w) => h("p", null, btn(w, () => { S.proposal = w; paint(); }, { cls: p === w ? "on" : "" }))),
    p && h("div.banner", { style: "border-color:#2b6c86;background:#10303d" }, h("p", null, WISHES[p].text), WISHES[p].steps.map((s) => h("div", { style: "font-family:ui-monospace,monospace;font-size:12px" }, s)), h("div.row", { style: "margin-top:8px" }, btn("Accept", () => { const ids = change(p, WISHES[p].run, "assistant"); S.proposal = null; select(ids); }, { cls: "main", disabled: Boolean(S.play) }), btn("Discard", () => { S.proposal = null; paint(); }))),
    h("h3", null, "What was changed"), S.history.length ? S.history.slice(-25).reverse().map((e) => h("div", null, h(e.by === "you" ? "span.dim" : "span.ok", null, `${e.by}: `), e.label)) : h("p.dim", null, "Nothing yet."));
}
function tablePanel() {
  const all = S.mission.instances.filter((i) => `${i.name} ${defOf(i).name}`.toLowerCase().includes(ui.filter) && (ui.walls || defOf(i).group !== "Building" || S.sel.has(i.id)));
  const cell = (i, key) => h("input", { type: "number", step: S.snap || 0.1, value: round(i[key]), style: "width:58px;padding:1px 4px", "data-k": `t${i.id}${key}`, disabled: Boolean(S.play), onchange: (e) => setField(i.id, key, Number(e.target.value)) });
  const table = h("div", null, h("div.row", { style: "margin-bottom:6px" }, h("input.grow", { value: ui.filter, placeholder: "Search objects", "data-k": "filter", oninput: (e) => { ui.filter = e.target.value.toLowerCase(); paint(); } }), check("with walls", ui.walls, (v) => (ui.walls = v))),
    h("table", null, h("tr", null, ["Name", "Kind", "x", "z", "Height", "Turn", "Refers to"].map((t) => h("th", null, t))), all.map((i) => h(`tr.pickable${S.sel.has(i.id) ? ".on" : ""}`, { onclick: (e) => e.target.tagName !== "INPUT" && e.target.tagName !== "BUTTON" && select([i.id], e.shiftKey) }, h("td", null, i.name), h("td.dim", null, defOf(i).name), ["x", "z", "y", "turn"].map((k) => h("td", null, cell(i, k))), h("td.dim", null, defOf(i).properties.filter(isRef).flatMap((p) => [valueOf(i, p)].flat()).filter(Boolean).map((id) => inst(id)?.name ?? "deleted").join(", "))))));
  return h("div", null, S.sel.size || S.play ? h("div.two", { style: "grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)" }, table, h("div", null, inspector())) : table);
}

// ---- The bar at the top
const SNAPS = { 1: "1 m", 0.5: "0.5 m", 0.25: "0.25 m", 0: "off" };
function topBar() {
  const t = S.tool.type, line = h("span.gap");
  if (S.play) return [h("b", { style: "color:#ffb98a" }, "▶ PLAYING A COPY"), h("span.dim", null, "Nothing can be edited until you stop"), h("span.gap"), btn("■ Stop", stop, { cls: "stop", title: "Ctrl+Enter" }), btn("↻ Restart", restart, { title: "From the same place" }), btn(S.paused ? "▶ Go on" : "❚❚ Pause", () => { S.paused = !S.paused; paint(); }, { title: "P", cls: S.paused ? "on" : "" }), btn("One step", () => { S.paused = S.oneStep = true; paint(); }, { title: "." }),
    h("span.dim", { id: "clock" }), h("span.grow"), h("span", null, "Carried: ", S.play.s.carried.map((id) => inst(id)?.name).join(", ") || "nothing")];
  const toggle = (label, on, fn, title) => btn(label, () => { fn(); paint(); }, { cls: on ? "on" : "", title });
  const next = (v) => ({ selected: "all", all: "off", off: "selected" })[v];
  return [btn("☰ Missions", startScreen), h("span.title", null, S.mission.title), h(S.unsaved ? "span.state.warn" : "span.state.ok", { title: "Every change is kept as a Draft in this browser" }, S.unsaved ? "● not in the file yet" : "✓ same as the file"), btn("Save file", save, { title: "Ctrl+S" }), line,
    btn("↶", () => { travel("undo", "redo"); paint(); }, { title: `Undo ${S.undo.at(-1)?.label ?? ""} (Ctrl+Z)`, disabled: !S.undo.length }), btn("↷", () => { travel("redo", "undo"); paint(); }, { title: "Do again (Ctrl+Shift+Z)", disabled: !S.redo.length }), h("span.gap"),
    btn("▶ Play", () => play(), { cls: "main", title: "Ctrl+Enter" }), btn("Play from here", () => setTool({ type: t === "playFrom" ? "select" : "playFrom" }), { cls: t === "playFrom" ? "on" : "", title: "Then click where the android starts" }), h("span.gap"),
    h("label.row", null, h("span.dim", null, "Snap"), pick(SNAPS, String(S.snap), (v) => { S.snap = Number(v); paint(); }, { title: "Hold Alt to place freely" })), h("label.row", null, h("span.dim", null, "Turn"), pick({ 90: "90°", 15: "15°" }, String(S.angle), (v) => { S.angle = Number(v); paint(); })), h("span.gap"),
    toggle(`Links: ${S.links}`, S.links !== "off", () => (S.links = next(S.links)), "Who refers to whom, and who hears whose events"), toggle(`Fields of View: ${S.fields}`, S.fields !== "off", () => (S.fields = next(S.fields))), toggle("Walls see-through", S.hideWalls, () => (S.hideWalls = !S.hideWalls)), toggle("Game light", S.gameLight, () => (S.gameLight = !S.gameLight)), h("span.gap"),
    btn("⟲", () => { view.look.yaw -= 90; }, { title: "Turn the view ( , )" }), btn("⟳", () => { view.look.yaw += 90; }, { title: "Turn the view ( . )" }), toggle("From above", view.look.pitch > 80, () => setPlan(view.look.pitch < 80)), btn("As in the game", () => { Object.assign(view.look, { yaw: 45, pitch: 35.26, height: 15 }); paint(); })];
}
function setPlan(plan) { Object.assign(view.look, plan ? { yaw: 0, pitch: 90, x: 0, z: 0, height: 15 } : { yaw: 45, pitch: 35.26, height: 17 }); S.fit = plan; paint(); }

// ---- The three layouts
const PANELS = { code: ["Code", () => codePanel()], definition: ["Object Definition", () => definitionPanel()], log: ["Log", logPanel], events: ["Events", eventsPanel], problems: ["Problems", problemsPanel], mission: ["Mission", missionPanel], assistant: ["Assistant and history", assistantPanel], objects: ["Objects", tablePanel] };
function badge(k) { const list = k === "problems" ? problems() : k === "log" ? S.log.filter((e) => e.kind === "error") : []; return list.length ? h(list.some((p) => p.bad || p.kind) ? "span.count" : "span.count.soft", null, list.length) : ""; }
const tabs = (list, on, set) => h("div.tabs", null, list.map((k) => h(`button${on === k ? ".on" : ""}`, { onclick: () => { set(k); paint(); } }, PANELS[k][0], badge(k))));
const pane = (id, ...c) => h("div.pane", { id, "data-scroll": id }, ...c);
const LAYOUTS = {
  A: () => [h("div", { id: "left" }, pane("outline", outline()), pane("catalog", catalog())), scene,
    h("div.pane", { id: "right", "data-scroll": `right${ui.right}${[...S.sel]}` }, h("div.row", { style: "margin-bottom:10px" }, btn("This object", () => { ui.right = "object"; paint(); }, { cls: ui.right === "object" ? "on" : "" }), btn("Its Object Definition", () => { ui.right = "definition"; paint(); }, { cls: ui.right === "definition" ? "on" : "" })), ui.right === "object" ? inspector() : definitionPanel(selected()[0]?.def ?? S.codeDef)),
    h("div", { id: "dock" }, tabs(["code", "log", "events", "problems", "assistant"], ui.dock, (k) => (ui.dock = k)), pane(`dock-${ui.dock}`, PANELS[ui.dock][1]()))],
  B: () => [scene, !S.play && h("div", { id: "bar" }, catalogBar()), S.sel.size ? h("div.pane", { id: "card", "data-scroll": `card${[...S.sel]}` }, inspector(true)) : null,
    h("div", { id: "dockB" }, ["mission", "code", "definition", "events", "log", "problems", "assistant"].map((k) => h(`button${ui.windows.has(k) ? ".on" : ""}`, { onclick: () => { ui.windows.has(k) ? ui.windows.delete(k) : ui.windows.set(k, null); paint(); } }, PANELS[k][0], badge(k)))),
    [...ui.windows].map(([k, at], n) => { at ??= { x: 20 + n * 34, y: 90 + n * 30, w: k === "code" ? 560 : 400, h: k === "mission" ? 480 : 360 }; ui.windows.set(k, at);
      const w = h("div.window", { style: `left:${at.x}px;top:${at.y}px;width:${at.w}px;height:${at.h}px` }, h("header", { onpointerdown: (e) => { if (e.target.tagName === "BUTTON") return; const dx = e.clientX - at.x, dy = e.clientY - at.y; const move = (m) => { at.x = Math.max(0, m.clientX - dx); at.y = Math.max(0, m.clientY - dy); w.style.left = `${at.x}px`; w.style.top = `${at.y}px`; }; addEventListener("pointermove", move); addEventListener("pointerup", () => removeEventListener("pointermove", move), { once: true }); } }, h("b", null, PANELS[k][0]), btn("✕", () => { ui.windows.delete(k); paint(); }, { title: "Close" })), pane(`w-${k}`, PANELS[k][1]()));
      new ResizeObserver(() => { if (w.isConnected && w.offsetWidth) Object.assign(at, { w: w.offsetWidth, h: w.offsetHeight }); }).observe(w); return w; })],
  C: () => [scene, h("div", { id: "book" }, tabs(["objects", "definition", "events", "mission", "log", "problems", "assistant"], ui.book, (k) => (ui.book = k)), pane(`book-${ui.book}`, ui.book === "definition" ? [h("div.row", { style: "margin-bottom:8px" }, pick(Object.fromEntries(Object.entries(S.mission.definitions).filter(([, d]) => !d.game).map(([k, d]) => [k, d.name])), S.codeDef, (v) => { S.codeDef = v; S.mark = null; paint(); }, { ariaLabel: "Object Definition" }), h("details.grow", { open: ui.things, ontoggle: (e) => (ui.things = e.target.open) }, h("summary", null, "Place something"), catalog())), definitionPanel(S.codeDef, true)] : [ui.book === "objects" && h("details", { open: ui.things ?? true, ontoggle: (e) => (ui.things = e.target.open), style: "margin-bottom:10px" }, h("summary", null, "Place something"), catalogBar()), PANELS[ui.book][1]()]))],
};
function drawPage() {
  const app = document.querySelector("#app"), focus = document.activeElement, key = focus?.dataset?.k, isCode = focus?.closest?.(".code");
  const scroll = Object.fromEntries([...app.querySelectorAll("[data-scroll]")].map((e) => [e.dataset.scroll, e.scrollTop]));
  const codeScroll = new Map([...editors].map(([k, e]) => [k, [e.element.scrollTop, e.element.scrollLeft]]));
  const caret = key && focus.type !== "number" ? focus.selectionStart : null;
  document.body.className = `${variant}${S.play ? " playing" : ""}`;
  app.replaceChildren(h("div", { id: "top" }, topBar()), ...LAYOUTS[variant]().flat().filter(Boolean));
  for (const e of app.querySelectorAll("[data-scroll]")) e.scrollTop = scroll[e.dataset.scroll] ?? 0;
  for (const [k, [y, x]] of codeScroll) Object.assign(editors.get(k).element, { scrollTop: y, scrollLeft: x });
  if (isCode && document.contains(focus)) focus.focus({ preventScroll: true });
  const again = key && app.querySelector(`[data-k="${CSS.escape(key)}"]`);
  if (again) { again.focus({ preventScroll: true }); if (caret !== null) again.setSelectionRange?.(caret, caret); }
  document.querySelector("#switcher").replaceChildren(...Object.entries(VARIANTS).map(([k, n]) => btn(`${k}  ${n}`, () => setVariant(k), { cls: k === variant ? "on" : "" })));
}
function setVariant(v) {
  variant = v;
  const url = new URL(location.href);
  url.searchParams.set("variant", v);
  try { history.replaceState(null, "", url); } catch { /* a file opened in a sandbox */ }
  if (!S.play) setPlan(v === "C");
  paint();
}

// ---- The mouse in the scene
const mouse = { x: 0, y: 0, inside: false, drag: null };
// Whoever paints the floor or chooses a start needs to see the floor, also behind walls.
const seeThrough = () => S.hideWalls || ["paint", "playFrom"].includes(S.tool.type);
const isHidden = (id) => seeThrough() && inst(id)?.def === "wall";
/** Where the android can start: exactly under the pointer, or the nearest free spot. null outside the Mission. */
function startSpot() {
  const p = placeUnder({ altKey: true }), { x0, z0, x1, z1 } = S.mission.size;
  if (p.x < x0 || p.x > x1 || p.z < z0 || p.z > z1) return null;
  const boxes = solidBoxes().filter((b) => b.part.blocks), tops = boxes.filter((b) => b.part.walkable);
  for (let far = 0; far < 4; far += 0.1) for (let k = 0; k < (far ? 24 : 1); k++) {
    const x = p.x + Math.cos((k * Math.PI) / 12) * far, z = p.z + Math.sin((k * Math.PI) / 12) * far;
    if (x < x0 + 0.4 || x > x1 - 0.4 || z < z0 + 0.4 || z > z1 - 0.4) continue;
    const y = groundAt(tops, x, z, p.y + 0.25);
    if (!boxes.some((b) => nearest(b, x, z).far < 0.37 && y < b.y1 - 0.01 && y + 1.85 > b.y0)) return { x: round(x), y, z: round(z) };
  }
  return null;
}
function placeUnder(e, leaveOut = new Set()) {
  const hit = view.hit(mouse.x, mouse.y, (id) => leaveOut.has(id) || isHidden(id) || defOf(inst(id) ?? { def: "wall" }).invisible), free = e?.altKey;
  const p = hit?.top && hit.y > 0.05 ? hit : view.spot(mouse.x, mouse.y);
  const x = snapped(p.x, free), z = snapped(p.z, free);
  return { x, z, y: p === hit ? round(groundAt(solidBoxes(leaveOut), x, z)) : 0 };
}
function turnSelected(way) { if (!S.sel.size) return; change("Turn", () => { for (const i of selected()) i.turn = (i.turn + way * S.angle + 360) % 360; }); paint(); }
function paintTile(e) {
  const p = view.spot(mouse.x, mouse.y), m = S.mission, x = Math.floor(p.x), z = Math.floor(p.z);
  if (!canPaint(x, z)) return;
  if (S.tool.floor === "erase" || e.shiftKey) delete m.floor.tiles[`${x},${z}`]; else m.floor.tiles[`${x},${z}`] = { type: S.tool.floor, turn: S.tool.turn };
  grow(m);
}
/** Up to 10 m beyond the edge: the Mission grows along. */
const canPaint = (x, z) => { const s = S.mission.size; return x >= s.x0 - 10 && x < s.x1 + 10 && z >= s.z0 - 10 && z < s.z1 + 10; };
function rowOf(e) {
  const a = mouse.drag.start, b = placeUnder(e), size = S.mission.definitions[S.tool.def].row, alongX = Math.abs(b.x - a.x) >= Math.abs(b.z - a.z);
  const length = alongX ? b.x - a.x : b.z - a.z, n = Math.round(Math.abs(length) / size) + 1;
  const turn = n === 1 ? S.tool.turn : alongX ? 0 : 90;
  return Array.from({ length: n }, (_, k) => ({ def: S.tool.def, x: a.x + (alongX ? Math.sign(length) * k * size : 0), y: a.y, z: a.z + (alongX ? 0 : Math.sign(length) * k * size), turn }));
}
const at = (e) => { const r = scene.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; };
scene.onpointerenter = () => (mouse.inside = true);
scene.onpointerleave = () => { mouse.inside = false; if (!mouse.drag) S.ghost = []; };
scene.oncontextmenu = (e) => e.preventDefault();
scene.addEventListener("wheel", (e) => { e.preventDefault(); const was = S.play ? null : view.spot(mouse.x, mouse.y); view.look.height = Math.min(40, Math.max(4, view.look.height * Math.exp(e.deltaY * 0.001))); if (was) { view.aim(); const q = view.spot(mouse.x, mouse.y); view.look.x += was.x - q.x; view.look.z += was.z - q.z; view.aim(); } }, { passive: false });
scene.onpointerdown = (e) => {
  if (e.target.closest("button")) return;
  document.activeElement?.blur?.();
  at(e);
  scene.setPointerCapture(e.pointerId);
  const hit = view.hit(mouse.x, mouse.y, isHidden), t = S.tool;
  if (e.button) { mouse.drag = { type: "pan", from: { ...mouse }, look: { x: view.look.x, z: view.look.z }, spot: view.spot(mouse.x, mouse.y), moved: false }; return; }
  if (S.play) return select(hit ? [hit.id] : []);
  if (t.type === "playFrom") { const from = startSpot(); return from && play(from); }
  if (t.type === "pick") {
    const i = inst(t.id), p = defOf(i).properties.find((q) => q.name === t.prop);
    if (!t.multi) { if (hit && hit.id !== t.id) { setValue([t.id], p, hit.id); setTool({ type: "select" }); } return; }
    const list = [valueOf(i, p)].flat();
    if (hit && !["wall", "android"].includes(inst(hit.id).def) && hit.id !== t.id) setValue([t.id], p, [...list, hit.id]);
    else { const spot = placeUnder(e); change(`Waypoint for ${i.name}`, (m) => (m.instances.find((x) => x.id === t.id).values[t.prop] = [...list, add(m, "waypoint", spot)])); paint(); }
    return;
  }
  if (t.type === "paint") { begin(); mouse.drag = { type: "paint" }; return paintTile(e); }
  if (t.type === "place") { mouse.drag = { type: "place", start: placeUnder(e) }; return; }
  if (hit) {
    if (e.shiftKey) return select([hit.id], true);
    if (!S.sel.has(hit.id)) select([hit.id]);
    const main = inst(hit.id);
    mouse.drag = { type: "move", id: hit.id, spot: hit, sx: mouse.x, sy: mouse.y, start: selected().map((i) => ({ i: i.id, x: i.x, y: i.y, z: i.z })), main: { x: main.x, z: main.z, y: main.y }, moved: false };
  } else { if (!e.shiftKey) select([]); mouse.drag = { type: "frame", x: mouse.x, y: mouse.y }; }
};
scene.onpointermove = (e) => {
  at(e);
  const d = mouse.drag, t = S.tool;
  if (d?.type === "pan") { const now = view.spot(mouse.x, mouse.y); if (!S.play) { view.look.x += d.spot.x - now.x; view.look.z += d.spot.z - now.z; } if (Math.hypot(mouse.x - d.from.x, mouse.y - d.from.y) > 4) d.moved = true; return; }
  if (S.play) return;
  if (d?.type === "paint") return paintTile(e);
  if (t.type === "place") S.ghost = d?.type === "place" && S.mission.definitions[t.def].row ? rowOf(e) : [{ def: t.def, turn: t.turn, ...placeUnder(e) }];
  if (t.type === "playFrom") { const from = startSpot(); S.ghost = from ? [{ def: "android", turn: 0, ...from }] : []; }
  if (d?.type === "move") {
    if (!d.moved && Math.hypot(mouse.x - d.sx, mouse.y - d.sy) < 5) return;
    if (!d.moved) { begin(); d.moved = true; }
    const gone = new Set(S.sel), over = d.start.length === 1 ? view.hit(mouse.x, mouse.y, (id) => gone.has(id) || isHidden(id) || defOf(inst(id)).invisible) : null;
    let x, z, y = d.start.length === 1 ? 0 : null;
    if (over?.top && over.y > 0.05) { x = snapped(over.x, e.altKey); z = snapped(over.z, e.altKey); y = round(groundAt(solidBoxes(gone), x, z)); }
    else { const p = view.spot(mouse.x, mouse.y, d.spot.y); x = snapped(d.main.x + p.x - d.spot.x, e.altKey); z = snapped(d.main.z + p.z - d.spot.z, e.altKey); }
    for (const s of d.start) { const i = inst(s.i); i.x = s.x + x - d.main.x; i.z = s.z + z - d.main.z; if (y !== null) i.y = y; }
  }
};
scene.onpointerup = (e) => {
  at(e);
  const d = mouse.drag, t = S.tool;
  mouse.drag = null;
  if (!d) return;
  if (d.type === "pan" && !d.moved && e.button === 2 && t.type !== "select") setTool({ type: "select" });
  if (d.type === "paint") commit("Paint the floor");
  if (d.type === "move" && d.moved) commit(`Move ${d.start.length === 1 ? inst(d.id).name : `${d.start.length} objects`}`);
  if (d.type === "place") { mouse.drag = d; const row = S.mission.definitions[t.def].row ? rowOf(e) : [{ def: t.def, turn: t.turn, ...placeUnder(e) }]; mouse.drag = null; const ids = change(`Place ${row.length > 1 ? `${row.length} × ` : ""}${S.mission.definitions[t.def].name}`, (m) => row.map(({ def, ...p }) => add(m, def, p))); S.sel = new Set(ids); }
  if (d.type === "frame" && Math.hypot(mouse.x - d.x, mouse.y - d.y) > 5) select(S.mission.instances.filter((i) => { const [x, y] = view.toScreen(i.x, i.y + 0.5, i.z); return !isHidden(i.id) && x > Math.min(d.x, mouse.x) && x < Math.max(d.x, mouse.x) && y > Math.min(d.y, mouse.y) && y < Math.max(d.y, mouse.y); }).map((i) => i.id), e.shiftKey);
  paint();
};
scene.ondblclick = () => { const i = selected()[0]; if (i && !S.play && S.tool.type === "select" && defOf(i).code) toCode(i.def); };
addEventListener("keydown", (e) => {
  if (ui.covers.length) { if (e.key === "Escape" && ui.covers.length) close(); return; }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === "Enter") { e.preventDefault(); document.activeElement?.blur?.(); return S.play ? stop() : play(); }
  if (mod && e.key === "s") { e.preventDefault(); return S.play ? null : save(); }
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== "checkbox") return;
  if (S.play) { if (mod) return; keys.add(e.code); if (!e.repeat) once[e.code] = true; if (e.code === "Space") e.preventDefault(); if (e.key === "p") S.paused = !S.paused; if (e.key === ".") S.paused = S.oneStep = true; if ("p.".includes(e.key)) paint(); return; }
  if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? travel("redo", "undo") : travel("undo", "redo"); return paint(); }
  if (mod && e.key === "y") { e.preventDefault(); travel("redo", "undo"); return paint(); }
  if (mod && e.key === "d") { e.preventDefault(); const ids = [...S.sel].filter((id) => inst(id)?.def !== "android"); if (ids.length) select(duplicate(ids)); return; }
  if (mod) return;
  const way = e.shiftKey ? -1 : 1;
  if (e.key.toLowerCase() === "r") { if (S.tool.turn !== undefined) { S.tool.turn = (S.tool.turn + (S.tool.type === "paint" ? 90 : S.angle) * way + 360) % 360; for (const g of S.ghost ?? []) g.turn = S.tool.turn; } else turnSelected(way); }
  if (e.key === "Delete" || e.key === "Backspace") remove([...S.sel]);
  if (e.key === "Escape") S.tool.type === "select" ? select([]) : setTool({ type: "select" });
  if (e.key === ",") view.look.yaw -= 90;
  if (e.key === ".") view.look.yaw += 90;
  const a = rad(view.look.yaw), arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  const lift = { PageUp: 0.25, PageDown: -0.25 }[e.key];
  if (S.sel.size && (arrow || lift)) {
    e.preventDefault();
    const s = S.snap || 0.05, [x, z] = arrow ? outOf(arrow[0], arrow[1], a) : [0, 0], alongX = Math.abs(x) >= Math.abs(z) - 1e-6;
    change("Nudge", () => { for (const i of selected()) { if (arrow) alongX ? (i.x += Math.sign(x) * s) : (i.z += Math.sign(z) * s); else i.y = Math.max(0, i.y + lift); } });
    paint();
  }
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
addEventListener("beforeunload", (e) => { if (S.undo.length) e.preventDefault(); });

// ---- What is drawn over the scene
const project = (x, y, z) => view.toScreen(x, y, z).map((v) => Math.round(v * 10) / 10);
const path = (points, more) => `<path d="M${points.map((p) => p.join(" ")).join("L")}" fill="none" ${more}/>`;
const text = (x, y, t, colour = "#fff", size = 12) => `<text x="${x}" y="${y}" fill="${colour}" font-size="${size}" font-weight="600" text-anchor="middle" paint-order="stroke" stroke="#0b1016" stroke-width="4" stroke-linejoin="round">${escape(String(t))}</text>`;
const ring = (x, y, z, r, more) => path(Array.from({ length: 49 }, (_, i) => project(x + Math.cos((i * Math.PI) / 24) * r, y, z + Math.sin((i * Math.PI) / 24) * r)), more);
function outlineOf(o, more) {
  const d = defOf(o), list = boxesOf(o, { parts: d.parts.map((p) => (p.boxes.length ? p : { ...p, boxes: [[0, d.character ? 0.9 : 0.5, 0, 0.7, d.character ? 1.85 : 1, 0.7]] })) }, () => true);
  return list.map((b) => {
    const c = (sx, sz, y) => { const [x, z] = outOf((sx * b.w) / 2, (sz * b.d) / 2, b.a); return project(b.x + x, y, b.z + z); };
    const low = [c(-1, -1, b.y0), c(1, -1, b.y0), c(1, 1, b.y0), c(-1, 1, b.y0)], high = [c(-1, -1, b.y1), c(1, -1, b.y1), c(1, 1, b.y1), c(-1, 1, b.y1)];
    return path([...low, low[0]], more) + path([...high, high[0]], more) + low.map((p, i) => path([p, high[i]], more)).join("");
  }).join("");
}
const middle = (o) => { const d = defOf(o), p = partPlace(o, d.parts[0]); return [p.x, p.y + (d.parts[0].boxes[0] ? d.parts[0].boxes[0][4] / 2 : 0.5), p.z]; };
function arrow(a, b, colour, label, dashed) {
  const p = project(...middle(a)), q = project(...middle(b)), far = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2 - Math.min(90, far * 0.25);
  const angle = (Math.atan2(q[1] - my, q[0] - mx) * 180) / Math.PI;
  return `<path d="M${p}Q${mx} ${my} ${q}" fill="none" stroke="#0b1016" stroke-width="5" opacity=".5"/><path d="M${p}Q${mx} ${my} ${q}" fill="none" stroke="${colour}" stroke-width="2" ${dashed ? 'stroke-dasharray="7 5"' : ""}/><path d="M0 0L-11 -5L-11 5Z" fill="${colour}" transform="translate(${q}) rotate(${angle})"/>${label ? text(0.09 * p[0] + 0.42 * mx + 0.49 * q[0], 0.09 * p[1] + 0.42 * my + 0.49 * q[1], label, colour) : ""}`;
}
function overlay() {
  let out = "";
  const list = S.play ? S.play.objects : S.mission.instances, by = (id) => list.find((o) => o.id === id);
  for (const id of S.sel) { const o = by(id); if (o && !o.holder) out += outlineOf(o, 'stroke="#57d7ff" stroke-width="1.5"'); }
  if (S.hoverId && by(S.hoverId)) out += outlineOf(by(S.hoverId), 'stroke="#ffd479" stroke-width="2"');
  if (S.play) {
    const { s, android } = S.play;
    for (const n of s.noises) out += ring(n.x, 0.03, n.z, n.reach * Math.min(1, n.age * 4), `stroke="#fff" opacity="${0.6 * (1 - n.age * 2)}"`);
    for (const o of list) if (defOf(o).watcher && (o.front || o.state === "noticed")) { const [x, y] = project(o.x, defOf(o).character ? 2.3 : 3.1, o.z); out += text(x, y, o.state === "noticed" ? "!" : "?", o.state === "noticed" ? "#ff5a48" : "#ffc21a", 26); }
    for (const o of list) if (o.off) { const [x, y] = project(...middle(o)); out += text(x, y - 14, "code switched off", "#ff6b5b"); }
    if (s.target) { const o = by(s.target.id), [x, y] = project(...middle(o)); out += outlineOf(o, 'stroke="#fff" stroke-width="1.5"') + text(x, y - 16, `E  ${s.target.label}: ${o.name}`); }
    if (!s.grounded) out += ring(android.x, 0.03, android.z, 0.3, 'stroke="#fff"');
    return out;
  }
  for (const l of links()) {
    const near = S.sel.has(l.owner) || S.sel.has(l.from) || S.sel.has(l.to), hovered = S.hoverEvent && l.events?.has(S.hoverEvent);
    if (S.hoverEvent ? !hovered : S.links === "off" ? !(l.kind === "route" && S.sel.has(l.owner)) : S.links !== "all" && !near) continue;
    if (l.kind === "route") {
      const a = by(l.from), b = by(l.to), p = project(a.x, 0.1, a.z), q = project(b.x, 0.1, b.z), t = project(b.x, 1.2, b.z);
      out += path([p, q], 'stroke="#66e0a3" stroke-width="2.5" stroke-dasharray="2 6" stroke-linecap="round"') + `<path d="M6 0L-6 -5L-6 5Z" fill="#66e0a3" transform="translate(${(p[0] + q[0]) / 2} ${(p[1] + q[1]) / 2}) rotate(${(Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI})"/>` + text(t[0], t[1], l.label, "#66e0a3", 15);
    } else out += arrow(by(l.from), by(l.to), l.kind === "event" ? "#ffb020" : "#57d7ff", hovered ? S.hoverEvent : l.label, l.kind === "event");
  }
  const seen = new Set();
  for (const p of problems()) for (const o of p.id ? [by(p.id)] : p.def ? list.filter((i) => i.def === p.def) : []) { if (seen.has(o.id)) continue; seen.add(o.id); const [x, y] = project(...middle(o)); out += text(x, y - 12, "⚠", p.bad ? "#ff6b5b" : "#ffc247", 17); }
  if (S.reach) for (const t of reachable()) { const [x, y] = project(t.b.x, t.h, t.b.z); out += text(x, y, t.how ?? "too high", { "walk up": "#66e0a3", jump: "#66e0a3", climb: "#57d7ff" }[t.how] ?? "#ff6b5b") + text(x, y + 14, `${round(t.h)} m`, "#b9c8d8", 11); }
  if (S.proposal) for (const word of ["Yard camera", "Hall guard", "Warning light"]) if (WISHES[S.proposal].steps.join().includes(word)) { const o = list.find((i) => i.name === word); if (o) out += outlineOf(o, 'stroke="#66e0a3" stroke-width="2.5" stroke-dasharray="5 4"'); }
  const d = mouse.drag;
  if (d?.type === "frame") out += `<rect x="${Math.min(d.x, mouse.x)}" y="${Math.min(d.y, mouse.y)}" width="${Math.abs(d.x - mouse.x)}" height="${Math.abs(d.y - mouse.y)}" fill="#57d7ff22" stroke="#57d7ff"/>`;
  if (S.tool.type === "paint" && mouse.inside) {
    const p = view.spot(mouse.x, mouse.y), x = Math.floor(p.x), z = Math.floor(p.z), f = FLOORS[S.tool.floor === "erase" ? S.mission.floor.basic : S.tool.floor];
    if (!canPaint(x, z)) return out + text(mouse.x, mouse.y - 14, "too far from the Mission", "#ff6b5b");
    out += `<path d="M${[[x, z], [x + 1, z], [x + 1, z + 1], [x, z + 1]].map(([a, b]) => project(a, 0.02, b).join(" ")).join("L")}Z" fill="${f.colour}" stroke="#fff" stroke-width="2"/>`;
    if (S.tool.floor === S.mission.floor.basic) out += text(mouse.x, mouse.y - 22, `${f.title} is already the basic floor`, "#ffc247");
    for (const [name, reach] of [["walking", 2], ["running", 6]]) { const r = reach * f.factor; out += ring(x + 0.5, 0.02, z + 0.5, r, 'stroke="#ffd479" stroke-dasharray="4 4"') + text(...project(x + 0.5 + r, 0.02, z + 0.5), `${name} ${round(r)} m`, "#ffd479", 11); }
  }
  if (S.tool.type === "pick" && mouse.inside) { const hit = view.hit(mouse.x, mouse.y, isHidden), from = inst(S.tool.id); if (hit && hit.id !== S.tool.id) out += outlineOf(inst(hit.id), 'stroke="#ffd479" stroke-width="2"'); const a = project(...middle(from)); out += path([a, [mouse.x, mouse.y]], 'stroke="#57d7ff" stroke-width="2" stroke-dasharray="3 4"'); }
  for (const g of S.ghost ?? []) if (g.y > 0) { const [x, y] = project(g.x, g.y, g.z); out += text(x, y + 16, `on ${round(g.y)} m`); }
  return out;
}
function hintText() {
  if (S.play) return S.paused ? "Paused. Click an object to look into it, or go on step by step" : "W A S D move · Shift run · C crouch · Space jump or climb · E use · P pause · Ctrl+Enter stop";
  const t = S.tool;
  if (t.type === "place") return `${S.mission.definitions[t.def].name}: click to place${S.mission.definitions[t.def].row ? ", drag for a row" : ""} · R turns · Alt without snapping · Esc ends`;
  if (t.type === "paint") return "Paint by dragging · R turns the tile · Shift erases · rings: how far steps are heard here · Esc ends";
  if (t.type === "pick") return t.multi ? "Click objects in order, or the floor for a new waypoint · Esc ends" : `Click the object for "${t.prop}" · Esc ends`;
  if (t.type === "playFrom") return "Click where the android starts, exactly there or at the nearest free spot · Esc ends";
  return S.sel.size ? "Drag to move · R turns · arrows nudge · Page up/down height · Ctrl+D copies · Delete" : "Click or frame objects · right mouse button moves the view · wheel zooms · , and . turn the view";
}

let last = performance.now(), slow = 0;
function frame(now) {
  const seconds = Math.min(0.1, (now - last) / 1000);
  last = now;
  advance(seconds);
  slow += seconds;
  if (S.play && slow > 0.25) { slow = 0; dirty = true; }
  if (dirty && !pressed) { dirty = false; drawPage(); }
  const w = scene.clientWidth, hgt = scene.clientHeight;
  if (w && hgt) {
    view.resize(w, hgt);
    if (S.fit) { S.fit = false; const { x0, z0, x1, z1 } = S.mission.size; Object.assign(view.look, { x: (x0 + x1) / 2, z: (z0 + z1) / 2, height: Math.max(z1 - z0 + 3, ((x1 - x0 + 1) * hgt) / w) }); }
    const p = S.play, a = p?.android;
    if (p) Object.assign(view.look, { x: a.x, z: a.z });
    const objects = p ? p.objects : S.mission.instances;
    const watchers = new Set(objects.filter((o) => defOf(o)?.watcher && (p || S.fields === "all" || (S.fields === "selected" && S.sel.has(o.id)))).map((o) => o.id));
    const faded = p ? (frame.n = (frame.n ?? 0) + 1) % 6 ? frame.faded : (frame.faded = new Set([...view.covering(a.x, a.y + 1, a.z)].filter((id) => inst(id)?.def !== "android" && !defOf(inst(id) ?? { def: "wall" }).character))) : new Set(seeThrough() ? S.mission.instances.filter((i) => i.def === "wall").map((i) => i.id) : []);
    view.ghosts(S.mission, p ? [] : S.ghost ?? []);
    view.draw(S.mission, objects, { playing: Boolean(p), watchers, faded, crouching: p?.s.crouching, gameLight: p || S.gameLight, grid: p ? 0 : S.snap });
    svg.innerHTML = overlay();
    hint.textContent = hintText();
    const clock = document.querySelector("#clock");
    if (clock && p) clock.textContent = `${p.s.time.toFixed(2)} s, step ${p.s.steps}`;
    if (p?.s.result && result.hidden) result.replaceChildren(h("b", null, p.s.result.solved ? "Mission solved" : "Mission failed"), h("p.dim", null, p.s.result.reason ?? ""), h("div.row", { style: "justify-content:center" }, btn("↻ Restart", restart), btn("■ Stop", stop, { cls: "stop" })));
    result.hidden = !p?.s.result;
    const card = document.querySelector("#card"), i = card && objects.find((o) => S.sel.has(o.id));
    if (i && !mouse.drag) { const [x, y] = project(...middle(i)); card.style.left = `${Math.min(w - 460, x + 340 > w - 150 ? Math.max(10, x - 340) : x + 50)}px`; card.style.top = `${Math.min(Math.max(64, y - 90), Math.max(64, hgt - card.offsetHeight - 70))}px`; }
  }
  requestAnimationFrame(frame);
}
(async () => {
await loadModels();
view = createView(canvas);
preview = createPreview();
setVariant(variant);
document.querySelector("#loading").remove();
window.prototype = { S, ui, view, play, stop, setTool, select, setVariant, project, startScreen, frame: () => frame };
startScreen();
requestAnimationFrame(frame);
})();
