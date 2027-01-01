// PROTOTYPE. The page around the simulation: drawing, buttons, editor.
import { Simulation, STEP } from "./simulation.js";
import { makeMission } from "./mission.js";

const { code: original, api, wasm: base64, reference } = window.PROTOTYPE;
const wasm = new WebAssembly.Module(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
const $ = (id) => document.getElementById(id);
const clone = (v) => JSON.parse(JSON.stringify(v));
const names = Object.keys(original.waiting);

let code = clone(original);
let style = "waiting";
let shown = "Door";
let sim = null;
let mission = null;
let paused = false;
let slow = false;
let saved = null;
let errorLines = {};
let scenario = 0;
let stepsDone = 0;
let queue = Promise.resolve(); // restart, save and load one after the other

// ---- Log ----
function log(entry) {
  if (entry.line && entry.definition) errorLines[entry.definition] = entry.line;
  if (entry.definition) { shown = entry.definition; showEditor(); }
  const line = document.createElement("div");
  line.className = entry.kind;
  const time = document.createElement("time");
  time.textContent = entry.time === undefined ? "" : entry.time.toFixed(2);
  line.append(time, entry.text);
  if (entry.receivers) {
    const to = document.createElement("small");
    to.textContent = entry.receivers.length ? ` → ${entry.receivers.join(", ")}` : " → nobody listened";
    line.append(to);
  }
  const box = $("log");
  box.append(line);
  while (box.children.length > 400) box.firstChild.remove();
  box.scrollTop = box.scrollHeight;
}
const tool = (text) => log({ kind: "tool", text, time: sim ? sim.state.step * STEP : 0 });

// ---- Start, save, load ----
const options = { wasm, onLog: log };
function restart() {
  return (queue = queue.then(async () => {
    errorLines = {};
    $("log").textContent = "";
    mission = makeMission(style, code[style], api);
    const old = sim;
    sim = null;
    old?.dispose();
    sim = await Simulation.create(mission, options);
    saved = null;
    $("load").disabled = true;
    showEditor();
  }));
}
function save() {
  const data = sim.save(style === "waiting");
  saved = { data, style, code: JSON.stringify(code[style]) };
  $("load").disabled = false;
  const size = Math.round((JSON.stringify(data.state).length + (data.memory?.length ?? 0)) / 1000);
  tool(
    style === "waiting"
      ? `Saved: ${size} kB, a copy of the interpreter's memory with the running code inside`
      : `Saved: ${size} kB of plain data, without any code`,
  );
}
function load() {
  return (queue = queue.then(async () => {
    if (!saved) return;
    const old = sim;
    sim = null;
    old?.dispose();
    errorLines = {};
    mission = makeMission(style, code[style], api);
    sim = await Simulation.load(saved.data, mission, options);
    const changed = saved.code !== JSON.stringify(code[style]);
    tool(
      !changed
        ? "Loaded: everything goes on where it was"
        : style === "waiting"
          ? "Loaded: but the saved game still runs the OLD code; your change is not in it"
          : "Loaded: the saved game goes on with your CHANGED code",
    );
    showEditor();
  }));
}

// ---- Editor ----
function showEditor() {
  const text = code[style][shown];
  if ($("code").value !== text) $("code").value = text;
  const numbers = $("numbers");
  numbers.textContent = "";
  text.split("\n").forEach((_, i) => {
    const n = document.createElement(errorLines[shown] === i + 1 ? "b" : "span");
    n.textContent = i + 1;
    numbers.append(n, "\n");
  });
  numbers.scrollTop = $("code").scrollTop;
  for (const b of document.querySelectorAll("[data-style]")) b.classList.toggle("on", b.dataset.style === style);
  for (const b of $("objects").children) b.classList.toggle("on", b.textContent === shown);
  const count = (s) => code[s][shown].trim().split("\n").filter((l) => l.trim() && !l.startsWith("//")).length;
  $("lines").textContent = `${shown}: ${count("waiting")} lines with waiting, ${count("events")} without`;
}
for (const name of names) {
  const b = document.createElement("button");
  b.textContent = name;
  b.onclick = () => { shown = name; showEditor(); };
  $("objects").append(b);
}
$("code").oninput = (e) => { code[style][shown] = e.target.value; delete errorLines[shown]; showEditor(); };
$("code").onscroll = () => ($("numbers").scrollTop = $("code").scrollTop);
$("code").onkeydown = (e) => {
  if (e.key !== "Tab" || e.shiftKey) return;
  e.preventDefault();
  e.target.setRangeText("  ", e.target.selectionStart, e.target.selectionEnd, "end");
  e.target.oninput(e);
};
for (const b of document.querySelectorAll("[data-style]"))
  b.onclick = () => { style = b.dataset.style; openScenario(scenario); };
$("apply").onclick = restart;
$("reset").onclick = () => { code = clone(original); restart(); };

// ---- Playing ----
const can = {
  card: ["Pick up the key card", () => sim.use("card")],
  press: ["Press the door button", () => sim.use("button", "press")],
  through: ["Walk through the door", () => sim.walkAndroid({ x: 12, y: 5 })],
  seen: ["Walk into the camera's view", () => sim.walkAndroid({ x: 7.6, y: 2.4 })],
  hide: ["Walk back to the start", () => sim.walkAndroid({ x: 1.6, y: 8.4 })],
  alarm: ["Send an alarm by hand", () => sim.announce("camera", "alarm")],
};
for (const [label, run] of Object.values(can)) {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = () => sim && run();
  $("play").append(b);
}
$("pause").onclick = () => { paused = !paused; $("pause").textContent = paused ? "Go on" : "Pause"; $("pause").classList.toggle("on", paused); };
$("slow").onclick = () => { slow = !slow; $("slow").classList.toggle("on", slow); };
$("restart").onclick = () => openScenario(scenario);
$("save").onclick = () => sim && save();
$("load").onclick = load;
$("plan").onclick = (e) => {
  if (!sim) return;
  const box = e.target.getBoundingClientRect();
  sim.walkAndroid({ x: ((e.clientX - box.left) / box.width) * 16, y: ((e.clientY - box.top) / box.height) * 10 });
};

// ---- Walkthroughs ----
const insert = (object, before, line) => async () => {
  const text = code[style][object];
  const at = text.indexOf(before);
  if (at < 0) return tool("The line to change is gone; press “Undo my changes” first");
  const indent = "  ";
  code[style][object] = `${text.slice(0, at)}${line}\n${indent}${text.slice(at)}`;
  shown = object;
  await restart();
};
const scenarios = [
  {
    name: "The way through",
    text: "The android needs the key card before the button works. Compare how the Door and the Button are written in both styles.",
    look: "Door",
    steps: [["Press the button without the card", can.press[1], "The button refuses and says why."], ["Pick up the key card", can.card[1], "The key card needs no code at all."], ["Press the button again", can.press[1], "The door hears “action performed” from its opener and asks itself to open."], ["Walk through the door", can.through[1], "It closes by itself after three seconds. Press again if you were too slow, or open the Door's code and change that."]],
  },
  {
    name: "Alarm while opening",
    text: "The awkward case: the door is halfway open when the alarm comes. It has to forget what it was doing, close and lock.",
    look: "Door",
    steps: [["Pick up the key card", can.card[1], "Wait until the android has it."], ["Press the button", can.press[1], "Wait until the door starts to move."], ["Send the alarm now", can.alarm[1], "With waiting, behave(close) drops the waiting open(). Without waiting, the code has to remember the phase and stop its timer."], ["Press the button during the alarm", can.press[1], "The button works, but the door refuses: not available. Nobody reacts to that refusal; should the player notice?"]],
  },
  {
    name: "Interrupted guard",
    text: "The guard patrols, looks for the cause of an alarm, and goes back to its patrol. The door is closed, so it cannot reach the camera's side.",
    look: "Guard",
    steps: [["Send an alarm", can.alarm[1], "The guard leaves its route, looks around, then patrols again from its first point (with waiting) or from the next one (without waiting)."], ["Pick up the key card", can.card[1], ""], ["Press the button", can.press[1], ""], ["Walk through the door", can.through[1], "If the guard sees the android, it follows."]],
  },
  {
    name: "Code with a mistake",
    text: "The Siren's code names a Part that does not exist. Only that piece of code stops; everything else goes on.",
    look: "Siren",
    steps: [["Put a mistake into the Siren", () => insert("Siren", "self.parts.lamp.light = {", "self.parts.lamb.light = null;")(), "The Mission restarts with it. Nothing happens yet."], ["Send an alarm", can.alarm[1], "The log names the object and the line. Door and guard still react. But the siren never says “alarm over”, so the door stays locked for good."], ["Send another alarm", can.alarm[1], "The Siren tries again, because a mistake does not switch it off."]],
  },
  {
    name: "Endless loop",
    text: "The Siren's code never comes to an end. The game must not freeze.",
    look: "Siren",
    steps: [["Put an endless loop into the Siren", () => insert("Siren", "self.parts.lamp.light = {", "while (true) {}")(), "The Mission restarts with it."], ["Send an alarm", can.alarm[1], "The loop is stopped after a few milliseconds, and the Siren is switched off for the rest of the game."], ["Send another alarm", can.alarm[1], "The Siren no longer listens."]],
  },
  {
    name: "Save in the middle",
    text: "Save while the door is moving, then correct the code and load. This is where the two styles differ most.",
    look: "Door",
    steps: [["Pick up the key card", can.card[1], "Wait until the android has it."], ["Press the button", can.press[1], "Wait until the door starts to move."], ["Save now", () => save(), "Look at the size in the log."], ["Change “alarm over”: the Door also opens then", () => { code[style].Door = code[style].Door.replace('on("alarm over", () => self.setAvailable("open", true));', 'on("alarm over", () => {\n  self.setAvailable("open", true);\n  self.call("open");\n});'); shown = "Door"; showEditor(); tool("The Door's code is changed, but the running game does not know it yet"); }, "As if the author published a new version of the Mission."], ["Load the saved game", load, "The door goes on moving from where it was, in both styles."], ["Send an alarm and wait until it is over", can.alarm[1], "With waiting, the door stays closed: the save holds the old code. Without waiting, it opens: the new code is used."]],
  },
];
async function openScenario(index) {
  scenario = index;
  stepsDone = 0;
  code = clone(original);
  shown = scenarios[index].look;
  drawScenario();
  await restart();
}
function drawScenario() {
  const s = scenarios[scenario];
  [...$("tabs").children].forEach((b, i) => b.classList.toggle("on", i === scenario));
  const box = $("scenario");
  box.textContent = "";
  const p = document.createElement("p");
  p.textContent = s.text;
  const list = document.createElement("ol");
  s.steps.forEach(([label, run, note], i) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.textContent = label;
    b.disabled = i !== stepsDone;
    b.onclick = async () => { if (!sim) return; stepsDone = i + 1; drawScenario(); await run(); };
    li.append(b);
    if (i < stepsDone) {
      li.className = "done";
      const n = document.createElement("div");
      n.textContent = note;
      li.append(n);
    }
    list.append(li);
  });
  box.append(p, list);
}
scenarios.forEach((s, i) => {
  const b = document.createElement("button");
  b.textContent = s.name;
  b.onclick = () => openScenario(i);
  $("tabs").append(b);
});

// ---- State table ----
let previous = {};
function showState() {
  const nameOf = (v) => (v?.$ref ? (sim.state.objects[v.$ref]?.name ?? "removed") : Array.isArray(v) ? v.map(nameOf).join(", ") : String(v));
  const rows = [];
  for (const o of Object.values(sim.state.objects)) {
    if (o.definition === "Place") continue;
    const state = [];
    if (o.off) state.push(`switched off: ${o.off}`);
    if (o.holder) state.push(`carried by ${sim.state.objects[o.holder].name}`);
    if (o.seesAndroid) state.push("sees the android");
    if (o.sound) state.push(`♪ ${o.sound}`);
    for (const [name, p] of Object.entries(o.parts)) {
      if (p.light) state.push(`${name} ${p.light.flashing ? "flashes" : "glows"} ${p.light.color}`);
      if (p.box) state.push(`${name} ${Math.round(((p.x ?? 0) / 1.9) * 100)}% open`);
    }
    for (const [name, a] of Object.entries(o.actions)) if (a.available === false) state.push(`“${name}” not available`);
    const doing = sim.state.tasks.filter((t) => t.id === o.id).map((t) =>
      t.kind === "walk" ? "walks" : t.kind === "wait" ? `waits ${t.left.toFixed(1)} s` : t.kind === "timer" ? `timer “${t.name}” ${t.left.toFixed(1)} s` : `${t.kind === "turn" ? "turns" : "moves"} ${t.part}`);
    const properties = Object.entries(o.properties).map(([k, v]) => `${k}: ${v === null ? "–" : nameOf(v)}`);
    rows.push([o.name, state.join(", ") || "–", doing.join(", ") || "–", properties.join(", ") || "–", o.off]);
  }
  const body = $("state");
  body.textContent = "";
  for (const [name, state, doing, properties, off] of rows) {
    const tr = document.createElement("tr");
    for (const [key, text] of Object.entries({ name, state, doing, properties })) {
      const td = document.createElement("td");
      td.textContent = text;
      const id = name + key;
      if (key !== "doing" && previous[id]?.text !== text) previous[id] = { text, at: performance.now() };
      if (key !== "doing" && performance.now() - previous[id].at < 1500) td.className = "changed";
      if (off && key === "state") td.className = "bad";
      tr.append(td);
    }
    body.append(tr);
  }
}

// ---- Plan ----
const canvas = $("plan");
const g = canvas.getContext("2d");
const S = 80;
const colors = { red: "#d93025", green: "#1e8e3e" };
function draw() {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.scale(S, S);
  const objects = sim.state.objects;
  for (const o of Object.values(objects)) {
    const v = sim.view(o.id);
    if (!v) continue;
    const a = (v.direction * Math.PI) / 180;
    const half = (v.angle * Math.PI) / 360;
    g.beginPath();
    g.moveTo(v.x, v.y);
    g.arc(v.x, v.y, v.range, a - half, a + half);
    g.closePath();
    g.fillStyle = o.seesAndroid ? "rgba(217,48,37,.22)" : "rgba(214,158,20,.20)";
    g.fill();
  }
  g.fillStyle = "#6a7484";
  for (const w of mission.walls) g.fillRect(w.x, w.y, w.w, w.h);
  const dot = (o, r, fill) => { g.beginPath(); g.arc(o.x, o.y, r, 0, 7); g.fillStyle = fill; g.fill(); };
  const label = (o, text, dx, dy, align = "center") => { g.font = "0.28px system-ui"; g.textAlign = align; g.fillStyle = "#1d2530"; g.fillText(text, o.x + dx, o.y + dy); };
  const glow = (o, part) => {
    const light = o.parts[part]?.light;
    if (!light || (light.flashing && Math.floor(sim.state.step / 15) % 2)) return null;
    return colors[light.color] ?? light.color;
  };
  for (const o of Object.values(objects)) {
    if (o.holder || !o.visible) continue;
    if (o.definition === "Place") { g.strokeStyle = "#a9b2bf"; g.lineWidth = 0.04; g.beginPath(); g.arc(o.x, o.y, 0.2, 0, 7); g.stroke(); }
    if (o.definition === "Door") {
      g.save(); g.translate(o.x, o.y); g.rotate((o.rotation * Math.PI) / 180);
      const p = o.parts.leaf;
      g.fillStyle = o.actions.open.available === false ? "#d93025" : "#1d5fd1";
      g.fillRect((p.x ?? 0) - 1, -0.08, 2, 0.16);
      g.restore();
      label(o, o.name, 0.3, 1.6, "left");
    }
    if (o.definition === "Key card") { g.fillStyle = "#d93025"; g.fillRect(o.x - 0.2, o.y - 0.13, 0.4, 0.26); label(o, o.name, 0, 0.5); }
    if (o.definition === "Button") { dot(o, 0.18, glow(o, "knob") ?? "#1d2530"); label(o, o.name, -0.3, 0.1, "right"); }
    if (o.definition === "Siren") {
      const c = glow(o, "lamp");
      if (c) { g.globalAlpha = 0.25; dot(o, 0.7, c); g.globalAlpha = 1; }
      dot(o, 0.18, c ?? "#8b95a5"); label(o, o.off ? "Siren (off)" : "Siren", -0.3, 0.1, "right");
    }
    if (o.definition === "Camera") { dot(o, 0.2, glow(o, "head") ?? "#1d2530"); label(o, "Camera", -0.35, 0.1, "right"); }
    if (o.definition === "Guard" || o.definition === "Android") {
      dot(o, 0.3, o.definition === "Guard" ? "#b06a00" : "#1d5fd1");
      const a = (o.rotation * Math.PI) / 180;
      dot({ x: o.x + Math.cos(a) * 0.18, y: o.y + Math.sin(a) * 0.18 }, 0.08, "#fff");
      label(o, o.name, 0, 0.62);
    }
  }
}

// ---- Loop ----
let last = performance.now();
let rest = 0;
let shownAt = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const passed = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!sim) return;
  if (!paused) {
    rest += passed * (slow ? 0.25 : 1);
    while (rest >= STEP) { sim.step(); rest -= STEP; }
  }
  draw();
  if (now - shownAt > 150) { shownAt = now; showState(); }
}
$("reference").textContent = reference;
openScenario(0).then(() => requestAnimationFrame(frame));
window.demo = { get sim() { return sim; } };
