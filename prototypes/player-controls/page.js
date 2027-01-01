// PROTOTYPE for "How does the player move, aim and use objects?" (#160). Throwaway.
// Four ways to control the android, in one scene: ?variant=A to D, or keys 1 to 4.
import {
  AnimationMixer, Box3, BoxGeometry, BufferGeometry, Color, EdgesGeometry, Float32BufferAttribute, GreaterDepth, Group,
  HemisphereLight, Line, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PointLight, RingGeometry, SphereGeometry, Vector2, Vector3,
} from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createGameCamera, VIEW_HEIGHT } from "../../src/rendering/game-camera.ts";
import { createNightView } from "../../src/rendering/night-view.ts";
import { createSimulation, DT, hitBox, top } from "./simulation.js";

const $ = (q) => document.querySelector(q);
const MOVE = "<kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> move";
const REST = "<br><kbd>Shift</kbd> run · <kbd>Space</kbd> jump or climb · <kbd>C</kbd> crouch<br><kbd>G</kbd> put down · <kbd>Q</kbd> (hold) show everything usable · <kbd>R</kbd> start again · <kbd>H</kbd> hide the panels";
const VARIANTS = {
  A: { name: "Mouse points, or E", about: "<b>1. Your choice.</b> The mouse points; if it points at nothing, <kbd>E</kbd> uses the nearest object in front of the android.", keys: `${MOVE} · click or <kbd>E</kbd>: use${REST}` },
  B: { name: "Faces the mouse", about: "<b>2. The android faces the mouse.</b> It can walk sideways and backwards, as in many shooters.", keys: `${MOVE} · click: use${REST}` },
  C: { name: "Click to walk", about: "<b>3. The mouse does everything.</b> Click the floor to walk there, or an object to go there and use it. Double-click runs.", keys: `click: walk or use · keys still work${REST}` },
  D: { name: "Keys only", about: "<b>4. Keys only.</b> The nearest object in front of the android is chosen by itself.", keys: `${MOVE} · <kbd>E</kbd> use${REST}` },
};
const settings = {
  reach: 1.5, walkSpeed: 2, runSpeed: 5, turnSpeed: 720, slots: 8,
  space: "both", climbHeight: 2, autoCard: true, goThere: false, marker: true,
  highlight: "outline", show: "pointed", cover: "fade", faceMouse: false,
};
let variant = new URLSearchParams(location.search).get("variant") ?? "A";
if (!VARIANTS[variant]) variant = "A";

// ---- Page
const OPTIONS = [
  ["Using objects"],
  ["reach", "Reach", 0.5, 4, 0.1, "m"],
  ["goThere", "Click on something too far", { false: "says: too far", true: "walks there" }],
  ["autoCard", "Key card", { true: "used by itself", false: "choose it first" }],
  ["slots", "Can carry", { 8: "many things", 1: "one thing" }],
  ["Showing what is usable"],
  ["highlight", "Highlight", { outline: "outline", glow: "glow", none: "cursor only" }],
  ["show", "Highlighted", { pointed: "only the chosen one", reach: "all within reach" }],
  ["Moving"],
  ["walkSpeed", "Walking", 1, 5, 0.25, "m/s"],
  ["runSpeed", "Running", 3, 8, 0.25, "m/s"],
  ["turnSpeed", "Turning", 180, 1500, 60, "°/s"],
  ["space", "Space", { both: "climbs or jumps", jump: "only jumps", climb: "only climbs" }],
  ["climbHeight", "Climbs up to", 1, 2.5, 0.1, "m"],
  ["marker", "Spot below a jump", { true: "marked", false: "not marked" }],
  ["When something covers the android"],
  ["cover", "Show it by", { fade: "fading the object", hole: "a hole around it", silhouette: "a silhouette", none: "nothing" }],
];
for (const [key, label, a, b, step, unit] of OPTIONS) {
  const row = document.createElement(label ? "label" : "h2");
  $("#options").append(row);
  row.append(label ?? key);
  if (!label) continue;
  if (typeof a === "object") {
    const select = document.createElement("select");
    for (const [v, t] of Object.entries(a)) select.add(new Option(t, v));
    select.value = String(settings[key]);
    select.onchange = () => {
      const v = select.value;
      settings[key] = v === "true" ? true : v === "false" ? false : Number(v) || v;
      select.blur();
      drawBag();
    };
    row.append(select);
  } else {
    const range = Object.assign(document.createElement("input"), { type: "range", min: a, max: b, step });
    range.value = settings[key];
    const out = document.createElement("output");
    const show = () => (out.textContent = key === "turnSpeed" && settings[key] >= 1500 ? "at once" : `${settings[key]} ${unit}`);
    range.oninput = () => { settings[key] = Number(range.value); show(); };
    range.onchange = () => range.blur();
    show();
    const right = document.createElement("span");
    right.style.cssText = "display:flex;align-items:center";
    right.append(range, out);
    row.append(right);
  }
}
function setVariant(v) {
  variant = v;
  settings.faceMouse = v === "B";
  const url = new URL(location.href);
  url.searchParams.set("variant", v);
  try { history.replaceState(null, "", url); } catch { /* a file opened in a sandbox */ }
  $("#about").innerHTML = VARIANTS[v].about;
  $("#keys").innerHTML = VARIANTS[v].keys;
  $("#switcher").replaceChildren(...Object.entries(VARIANTS).map(([k, { name }], i) => {
    const b = document.createElement("button");
    b.textContent = `${i + 1}  ${name}`;
    b.className = k === v ? "on" : "";
    b.onclick = () => { setVariant(k); b.blur(); };
    return b;
  }));
  if (sim) sim.s.path = sim.s.then = null;
}
const css = (c) => `#${c.toString(16).padStart(6, "0")}`;
function drawBag() {
  const { s, byId } = sim;
  const note = document.createElement("span");
  note.textContent = s.carried.length ? (settings.autoCard ? "Carrying (click: put down)" : s.held ? "Now click the reader" : "Carrying: click one to choose it") : "Carrying nothing";
  $("#bag").replaceChildren(note, ...s.carried.map((id) => {
    const b = document.createElement("button");
    b.className = `item${s.held === id ? " held" : ""}`;
    b.textContent = byId(id).name;
    b.style.borderColor = css(byId(id).colour);
    b.onclick = () => { if (settings.autoCard) sim.putDown(id); else s.held = s.held === id ? null : id; b.blur(); drawBag(); };
    return b;
  }));
}
let messageTimer;
function showMessage(text) {
  $("#message").textContent = text;
  $("#message").style.opacity = 1;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => ($("#message").style.opacity = 0), 1800);
}
const svg = (body, x, y) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'>${body}</svg>`)}") ${x} ${y}`;
const HAND = "M11 15V6a2 2 0 0 1 4 0v7l1-.2V11a2 2 0 0 1 3.6-.6V13a2 2 0 0 1 3.4 0v2a2 2 0 0 1 3 1v5c0 5-3 8-8 8-4 0-6-2-8-5l-4-6c-1-2 1.5-3.5 3-2z";
const CURSORS = {
  none: `${svg("<circle cx='16' cy='16' r='7' fill='none' stroke='#000' stroke-width='3.5'/><circle cx='16' cy='16' r='7' fill='none' stroke='#fff' stroke-width='1.5'/><circle cx='16' cy='16' r='1.5' fill='#fff'/>", 16, 16)}, crosshair`,
  ok: `${svg(`<path d='${HAND}' fill='#57d7ff' stroke='#04202b' stroke-width='1.5'/>`, 13, 5)}, pointer`,
  no: `${svg(`<path d='${HAND}' fill='#8b959f' fill-opacity='.55' stroke='#111' stroke-width='1.5'/>`, 13, 5)}, not-allowed`,
};

// ---- Scene
let sim = createSimulation(settings);
const canvas = $("canvas");
const night = createNightView(canvas);
const { scene } = night;
const gameCamera = createGameCamera();
scene.add(new HemisphereLight(0xa9c4e0, 0x3a322a, 0.9));
const roomLight = new PointLight(0xfff0d0, 0, 12, 1.2);
roomLight.position.set(-5.6, 2.4, -6);
scene.add(roomLight);

const LOOKS = {
  wall: [0x6b737b, 0.8, 0.1], door: [0xc4622d, 0.5, 0.4], metal: [0x4d565f, 0.6, 0.4], device: [0x27313a, 0.5, 0.3],
  platform: [0x59646e, 0.7, 0.3], ramp: [0x59646e, 0.7, 0.3], watcher: [0x333b44, 0.5, 0.5], crate: [0x777777, 0.7, 0.3],
};
const hole = { centre: { value: new Vector2() }, radius: { value: 100 } };
/** Cuts a soft, dithered circle out of whatever covers the android. */
function cuttable(material) {
  const strength = { value: 0 };
  material.userData.strength = strength;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { holeCentre: hole.centre, holeRadius: hole.radius, holeStrength: strength });
    shader.fragmentShader = `uniform vec2 holeCentre; uniform float holeRadius; uniform float holeStrength;\n${shader.fragmentShader}`.replace(
      "void main() {",
      `void main() {
        float holeEdge = smoothstep(holeRadius * .65, holeRadius, distance(gl_FragCoord.xy, holeCentre));
        float holeNoise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
        if (holeStrength > .01 && holeEdge + (1. - holeStrength) < holeNoise + .01) discard;`,
    );
  };
  return material;
}
function rampGeometry(w, h, d) {
  const g = new BufferGeometry();
  const [a, b, c, e, f, k] = [[-w / 2, -h / 2, d / 2], [w / 2, -h / 2, d / 2], [w / 2, h / 2, d / 2], [-w / 2, -h / 2, -d / 2], [w / 2, -h / 2, -d / 2], [w / 2, h / 2, -d / 2]];
  g.setAttribute("position", new Float32BufferAttribute([a, b, c, e, k, f, a, c, k, a, k, e, b, f, k, b, k, c, a, e, f, a, f, b].flat(), 3));
  g.computeVertexNormals();
  return g;
}
const load = async (base64) => {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes.buffer, "");
};
async function main() {
const [androidFile, crateFile] = await Promise.all([load(window.MODELS.android), load(window.MODELS.crate)]);

const views = new Map();
function makeView(o) {
  const group = new Group();
  const b = o.box;
  const size = [b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0];
  const materials = [];
  const geometry = o.ramp ? rampGeometry(...size) : new BoxGeometry(...size);
  if (o.look === "crate") {
    const model = crateFile.scene.clone(true);
    model.traverse((m) => {
      if (!m.isMesh) return;
      m.material = cuttable(m.material.clone());
      m.castShadow = m.receiveShadow = true;
      materials.push(m.material);
    });
    const bounds = new Box3().setFromObject(model);
    const s = bounds.getSize(new Vector3());
    model.scale.multiply(new Vector3(size[0] / s.x, size[1] / s.y, size[2] / s.z));
    model.position.y -= 0.6;
    group.add(model);
  } else if (o.look !== "none") {
    const [color, roughness, metalness] = LOOKS[o.look] ?? [o.colour, 0.4, 0];
    const mesh = new Mesh(geometry, cuttable(new MeshStandardMaterial({ color, roughness, metalness })));
    mesh.castShadow = mesh.receiveShadow = true;
    materials.push(mesh.material);
    group.add(mesh);
  }
  if (o.look === "device") {
    const lamp = new Mesh(new BoxGeometry(size[0] * 0.55, size[1] * 0.4, size[2] + 0.03), new MeshStandardMaterial({ color: 0, emissive: 0xffb340, emissiveIntensity: 2 }));
    group.add(lamp);
    group.userData.lamp = lamp;
  }
  if (o.look === "watcher") {
    const eye = new Mesh(new SphereGeometry(0.16, 16, 12), new MeshStandardMaterial({ color: 0, emissive: 0x35d07f, emissiveIntensity: 3 }));
    eye.position.set(0.15, 0.8, 0);
    group.add(eye);
    group.userData.eye = eye;
  }
  if (o.action) {
    const outline = new LineSegments(new EdgesGeometry(new BoxGeometry(...size.map((v) => v + 0.06))), new LineBasicMaterial({ color: new Color(0x57d7ff).multiplyScalar(2.5), depthTest: false, transparent: true }));
    outline.renderOrder = 10;
    outline.visible = false;
    group.add(outline);
    group.userData.outline = outline;
  }
  group.userData.materials = materials;
  group.userData.cover = 0;
  scene.add(group);
  views.set(o.id, group);
}
function buildViews() {
  for (const g of views.values()) scene.remove(g);
  views.clear();
  sim.objects.forEach(makeView);
}
buildViews();

const android = androidFile.scene;
const mixer = new AnimationMixer(android);
const clips = Object.fromEntries(androidFile.animations.map((c) => [c.name, mixer.clipAction(c)]));
const bones = {};
const silhouettes = [];
const skins = [];
android.traverse((m) => {
  if (m.isBone) bones[m.name] = m;
  if (m.isMesh) skins.push(m);
});
for (const m of skins) {
  m.castShadow = m.receiveShadow = true;
  m.frustumCulled = false;
  m.renderOrder = 2;
  const ghost = m.clone();
  ghost.material = new MeshBasicMaterial({ color: new Color(0x1fa6d6), depthFunc: GreaterDepth, depthWrite: false });
  ghost.castShadow = false;
  ghost.renderOrder = 1;
  m.parent.add(ghost);
  silhouettes.push(ghost);
}
const rest = new Map(Object.values(bones).map((b) => [b, b.quaternion.clone()]));
scene.add(android);

const ring = (r0, r1, color) => {
  const m = new Mesh(new RingGeometry(r0, r1, 40), new MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }));
  m.rotation.x = -Math.PI / 2;
  m.visible = false;
  scene.add(m);
  return m;
};
const landing = ring(0.24, 0.34, 0xffffff);
const goal = ring(0.16, 0.26, 0x57d7ff);
const sight = new Line(new BufferGeometry(), new LineBasicMaterial({ color: 0xff4030 }));
sight.frustumCulled = false;
scene.add(sight);

function fit() {
  night.setSize(innerWidth, innerHeight);
  gameCamera.fit(innerWidth / innerHeight, VIEW_HEIGHT);
}
addEventListener("resize", fit);
fit();

// ---- Input
const held = new Set();
let jump = false;
const mouse = { x: innerWidth / 2, y: innerHeight / 2, over: false };
const DIRECTIONS = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
  held.add(e.code);
  if (e.repeat) return;
  if (e.code === "Space") jump = true;
  if (e.code === "KeyC") sim.s.crouching = !sim.s.crouching;
  if (e.code === "KeyH") for (const q of ["#intro", "#options"]) $(q).hidden = !$(q).hidden;
  if (e.code === "KeyG") { sim.putDown(); drawBag(); }
  if (e.code === "KeyE" && chosen) { sim.use(chosen); drawBag(); }
  if (e.code === "KeyR") { sim = createSimulation(settings); buildViews(); drawBag(); }
  const n = "1234".indexOf(e.key);
  if (n >= 0) setVariant("ABCD"[n]);
});
addEventListener("keyup", (e) => held.delete(e.code));
addEventListener("blur", () => held.clear());
addEventListener("mousemove", (e) => Object.assign(mouse, { x: e.clientX, y: e.clientY, over: e.target === canvas }));
canvas.addEventListener("mousedown", (e) => {
  if (e.button !== 0 || variant === "D") return;
  Object.assign(mouse, { x: e.clientX, y: e.clientY, over: true });
  const run = e.detail > 1 || e.shiftKey;
  const o = pointedAt();
  if (o) {
    if (variant === "C" || settings.goThere) sim.walkAndUse(o, run);
    else sim.use(o);
    drawBag();
  } else if (variant === "C") {
    const p = groundUnderMouse();
    if (p) sim.walkTo(p, run);
  }
});

const AWAY = { x: -1, y: -1, z: -1 };
function mouseRay() {
  const v = new Vector3((mouse.x / innerWidth) * 2 - 1, 1 - (mouse.y / innerHeight) * 2, -1).unproject(gameCamera.camera);
  return { p: { x: v.x, y: v.y, z: v.z }, d: { x: AWAY.x * 80, y: AWAY.y * 80, z: AWAY.z * 80 } };
}
function seeThrough(o) {
  const g = views.get(o.id);
  if (settings.cover === "fade") return g.userData.cover > 0.3;
  if (settings.cover !== "hole" || g.userData.cover < 0.3) return false;
  const c = screenOf({ x: sim.s.x, y: sim.s.y + 0.9, z: sim.s.z });
  return Math.hypot(c.x - mouse.x, c.y - mouse.y) < (HOLE * innerHeight) / VIEW_HEIGHT;
}
/** The usable object under the mouse. Small ones get a margin; the closest centre wins. */
function pointedAt() {
  if (!mouse.over) return null;
  const { p, d } = mouseRay();
  let wall = 1;
  for (const o of sim.objects) {
    if (!o.blocks || o.ramp || seeThrough(o)) continue;
    wall = Math.min(wall, hitBox(p, d, o.box) ?? 1);
  }
  let best = null;
  let bestDistance = Infinity;
  for (const o of sim.objects) {
    if (!o.action || !sim.present(o)) continue;
    const t = hitBox(p, d, o.box, 0.1);
    if (t === null || t > wall + 0.0004) continue;
    const c = screenOf(sim.middle(o));
    const away = Math.hypot(c.x - mouse.x, c.y - mouse.y);
    if (away < bestDistance) [best, bestDistance] = [o, away];
  }
  return best;
}
function groundUnderMouse() {
  const { p, d } = mouseRay();
  let t = p.y / 80;
  for (const o of sim.objects) {
    if (!o.walkable) continue;
    if (o.ramp) {
      for (let k = 0; k < t; k += 0.0005) {
        const x = p.x + d.x * k, y = p.y + d.y * k, z = p.z + d.z * k;
        if (x > o.box.x0 && x < o.box.x1 && z > o.box.z0 && z < o.box.z1 && y <= top(o, x, z)) { t = k; break; }
      }
    } else t = Math.min(t, hitBox(p, d, o.box) ?? 1);
  }
  return { x: p.x + d.x * t, y: Math.max(0, p.y + d.y * t), z: p.z + d.z * t };
}
function aimPoint() {
  const { p } = mouseRay();
  const k = p.y - sim.s.y - 0.9;
  return { x: p.x - k, z: p.z - k };
}
function screenOf({ x, y, z }) {
  const v = new Vector3(x, y, z).project(gameCamera.camera);
  return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
}
function inFront() {
  let best = null;
  let bestScore = Infinity;
  for (const o of sim.objects) {
    if (!o.action || !sim.present(o)) continue;
    const why = sim.problem(o);
    if (why === "far" || why === "behind") continue;
    const m = sim.middle(o);
    const d = Math.hypot(m.x - sim.s.x, m.z - sim.s.z) || 0.01;
    const ahead = ((m.x - sim.s.x) * sim.s.facing.x + (m.z - sim.s.z) * sim.s.facing.z) / d;
    if (ahead < 0.2) continue;
    const score = d + (1 - ahead) * 1.5;
    if (score < bestScore) [best, bestScore] = [o, score];
  }
  return best;
}

// ---- Drawing
const HOLE = 1.7;
let chosen = null;
let byKey = false;
let crouch = 0;
function pose(s) {
  const name = s.speed > 0.1 || !s.grounded ? (s.speed > 3.2 || !s.grounded ? "run" : "walk") : null;
  for (const [n, a] of Object.entries(clips)) n === name ? a.play() : a.stop();
  if (name) {
    const length = clips[name].getClip().duration;
    const t = s.grounded ? s.distance / (name === "walk" ? 1.5 : 5.4) : 0.15;
    mixer.setTime(((t % length) + length) % length);
  } else for (const [b, q] of rest) b.quaternion.copy(q);
  crouch += ((s.crouching ? 1 : 0) - crouch) * 0.2;
  if (crouch > 0.01) {
    // No crouching clip exists, so knees, hips and back are bent here.
    const right = new Vector3(1, 0, 0).applyAxisAngle(new Vector3(0, 1, 0), android.rotation.y);
    const bend = (bone, angle) => {
      bone.updateWorldMatrix(true, false);
      const q = bone.parent.getWorldQuaternion(bone.quaternion.clone()).invert();
      bone.quaternion.premultiply(bone.quaternion.clone().setFromAxisAngle(right.clone().applyQuaternion(q), angle * crouch));
    };
    bend(bones.LeftUpLeg, -1.35);
    bend(bones.RightUpLeg, -1.35);
    bend(bones.LeftLeg, 2.2);
    bend(bones.RightLeg, 2.2);
    bend(bones.LeftFoot, -0.85);
    bend(bones.RightFoot, -0.85);
    bend(bones.Spine, 0.75);
    bend(bones.Head, -0.5);
    android.updateMatrixWorld(true);
    const foot = Math.min(...[bones.LeftToeBase, bones.RightToeBase].map((b) => b.getWorldPosition(new Vector3()).y));
    android.position.y -= Math.max(0, foot - s.y - 0.05) * crouch;
  }
}
function draw(before, k) {
  const { s } = sim;
  const mix = (a) => before[a] + (s[a] - before[a]) * k;
  const p = { x: mix("x"), y: mix("y"), z: mix("z") };
  android.position.set(p.x, p.y, p.z);
  android.rotation.y = Math.atan2(s.facing.x, s.facing.z);
  pose(s);
  for (const g of silhouettes) g.visible = settings.cover === "silhouette";
  gameCamera.follow(p);

  const ratio = devicePixelRatio;
  const c = screenOf({ ...p, y: p.y + 0.9 });
  hole.centre.value.set(c.x * ratio, (innerHeight - c.y) * ratio);
  hole.radius.value = ((HOLE * innerHeight) / VIEW_HEIGHT) * ratio;

  const pointed = variant === "D" ? null : pointedAt();
  byKey = !pointed && (variant === "A" || variant === "D");
  chosen = byKey ? inFront() : pointed;
  const why = chosen && sim.problem(chosen);
  const showAll = held.has("KeyQ");
  for (const o of sim.objects) {
    const g = views.get(o.id);
    const b = o.box;
    g.visible = sim.present(o);
    g.position.set((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
    if (o.id === "door") {
      g.scale.x = Math.max(0.01, (b.x1 - b.x0) / 1.4);
    }
    const covers = o.blocks && [0.15, 0.9, 1.7].some((h) =>
      hitBox({ x: p.x, y: p.y + h * (s.crouching ? 0.6 : 1), z: p.z }, { x: 30, y: 30, z: 30 }, b, h === 0.9 ? 0.15 : 0) !== null);
    g.userData.cover += ((covers ? 1 : 0) - g.userData.cover) * 0.15;
    const fade = settings.cover === "fade" ? g.userData.cover : 0;
    const usable = o.action && sim.present(o);
    const lit = usable && (o === chosen || showAll || (settings.show === "reach" && !sim.problem(o)));
    const weak = o !== chosen || Boolean(why);
    for (const m of g.userData.materials) {
      if (m.transparent !== fade > 0.02) { m.transparent = fade > 0.02; m.needsUpdate = true; }
      m.opacity = 1 - fade * 0.78;
      m.depthWrite = fade < 0.5;
      m.userData.strength.value = settings.cover === "hole" ? g.userData.cover : 0;
      if (o.action) {
        m.emissive.set(lit && settings.highlight === "glow" ? 0x57d7ff : 0);
        m.emissiveIntensity = weak ? 0.5 : 1.6;
      }
    }
    if (g.userData.outline) {
      g.userData.outline.visible = Boolean(lit && (settings.highlight === "outline" || showAll));
      g.userData.outline.material.opacity = weak ? 0.4 : 1;
    }
    if (g.userData.lamp) g.userData.lamp.material.emissive.set(o.available === false ? 0x552222 : o.id === "reader" && sim.byId("door").opening ? 0x35d07f : 0xffb340);
    if (g.userData.eye) g.userData.eye.material.emissive.set(s.seen ? 0xff2010 : 0x35d07f);
  }
  roomLight.intensity = s.lights ? 40 : 0;

  const g = sim.groundAt(s.x, s.z, s.y);
  landing.visible = settings.marker && !s.grounded;
  landing.position.set(p.x, g + 0.03, p.z);
  const end = s.path?.at(-1);
  goal.visible = Boolean(end);
  if (end) goal.position.set(end.x, sim.groundAt(end.x, end.z, 9) + 0.03, end.z);
  sight.visible = s.seen;
  if (s.seen) sight.geometry.setFromPoints([new Vector3(-8.9, 1.7, 5.5), new Vector3(p.x, p.y + (s.crouching ? 0.9 : 1.6), p.z)]);

  canvas.style.cursor = variant === "D" ? "default" : CURSORS[!chosen || byKey ? "none" : why && !(why !== "unavailable" && (variant === "C" || settings.goThere)) ? "no" : "ok"];
  const hint = $("#hint");
  hint.style.display = chosen ? "block" : "none";
  if (chosen) {
    const at = byKey ? screenOf({ ...sim.middle(chosen), y: chosen.box.y1 + 0.25 }) : { x: mouse.x + 20, y: mouse.y + 14 };
    hint.style.left = `${at.x}px`;
    hint.style.top = `${at.y}px`;
    hint.className = why ? "no" : "";
    const walks = variant === "C" || settings.goThere;
    hint.textContent = `${chosen.name} · ${why === "unavailable" ? "not available" : why && walks ? `go there: ${chosen.action}` : why === "far" ? "too far" : why === "behind" ? "something is in the way" : (byKey ? "E: " : "") + chosen.action}`;
  }
  night.draw(gameCamera.camera);
}
function drawState() {
  const { s } = sim;
  const how = s.climb ? "climbing" : !s.grounded ? "in the air" : s.speed < 0.1 ? "standing" : s.speed > 3.2 ? "running" : "walking";
  $("#state").textContent = `Android: ${s.crouching ? "crouching, " : ""}${how}, ${s.speed.toFixed(1)} m/s
Place: ${s.x.toFixed(1)} / ${s.z.toFixed(1)}, height ${s.y.toFixed(2)} m
Chosen: ${chosen?.name ?? "nothing"}
Watcher: ${s.seen ? "sees the android" : "sees nothing"}`;
}

let last;
let pending = 0;
let before = { ...sim.s };
function frame(now) {
  pending += Math.min(0.1, (now - (last ?? now)) / 1000);
  last = now;
  while (pending >= DT) {
    pending -= DT;
    before = { x: sim.s.x, y: sim.s.y, z: sim.s.z };
    let x = 0;
    let y = 0;
    for (const code of held) {
      x += DIRECTIONS[code]?.[0] ?? 0;
      y += DIRECTIONS[code]?.[1] ?? 0;
    }
    x = Math.sign(x);
    y = Math.sign(y);
    sim.step({ x: x + y, z: y - x, run: held.has("ShiftLeft") || held.has("ShiftRight"), jump, aim: mouse.over ? aimPoint() : null });
    jump = false;
    if (sim.s.messages.length) { showMessage(sim.s.messages.at(-1)); sim.s.messages.length = 0; drawBag(); }
  }
  draw(before, pending / DT);
  drawState();
  requestAnimationFrame(frame);
}
window.proto = { get sim() { return sim; }, screenOf, settings };
setVariant(variant);
drawBag();
$("#loading").remove();
requestAnimationFrame(frame);
}
void main();
