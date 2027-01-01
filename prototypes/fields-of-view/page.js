// PROTOTYPE for "How do cameras and guards notice the android?" (#162). Throwaway.
// Three ways to show the danger, in one scene: ?variant=A to C, or keys 1 to 3.
import {
  AnimationMixer, Box3, BoxGeometry, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group,
  HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, PointLight, RingGeometry,
  ShaderMaterial, SphereGeometry, SpotLight, Vector3,
} from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { createGameCamera, VIEW_HEIGHT } from "../../src/rendering/game-camera.ts";
import { createNightView } from "../../src/rendering/night-view.ts";
import { bodyPoints, createSimulation, crossings, DT, FLOORS, hitBox, inField, lineFree } from "./simulation.js";

const $ = (q) => document.querySelector(q);
const VARIANTS = {
  A: { name: "Area on the floor", about: "<b>1. Area on the floor.</b> Filled: you are seen there. Striped: you are seen there only if you stand, so crouch. Yellow grows towards you while you are being noticed. <kbd>F</kbd> switches the areas on and off." },
  B: { name: "Beam of light", about: "<b>2. Beam of light.</b> Each watcher carries a lamp, and what it lights up is roughly what it sees. Shadows are safe. No other marking." },
  C: { name: "Only when asked", about: "<b>3. Only when asked.</b> The scene stays clean. Point at a watcher or hold <kbd>Q</kbd> to see its field. It also appears while that watcher sees you." },
};
const settings = {
  shape: "wedge", range: 1, angle: 1, body: "upper",
  notice: "build", seconds: 1.5, lost: 3, slowCrouch: false, glimpse: true,
  hearing: true, floors: true, rings: true, marks: true,
};
const defaults = { ...settings };
let variant = new URLSearchParams(location.search).get("variant") ?? "A";
if (!VARIANTS[variant]) variant = "A";

const OPTIONS = [
  ["Field of view"],
  ["shape", "Shape", { wedge: "wedge, any height", cone: "round cone, tilted" }],
  ["range", "Range", 0.5, 1.5, 0.05, "×"],
  ["angle", "Width", 0.5, 2, 0.05, "×"],
  ["body", "Seen by", { upper: "head or chest", any: "any part, knees too", chest: "chest only" }],
  ["Noticing"],
  ["notice", "Noticed", { build: "builds up", instant: "at once" }],
  ["seconds", "Time at full range", 0.3, 4, 0.1, "s"],
  ["slowCrouch", "Crouching", { false: "makes no difference", true: "doubles the time" }],
  ["lost", "Lost when unseen for", 0.5, 8, 0.5, "s"],
  ["glimpse", "Guard, at a glimpse", { true: "stops and looks", false: "goes on" }],
  ["Hearing"],
  ["hearing", "Guards hear steps", { true: "yes", false: "no" }],
  ["floors", "Floor Type", { true: "changes loudness", false: "makes no difference" }],
  ["rings", "Show how far", { true: "ring at each step", false: "not shown" }],
  ["Display"],
  ["marks", "Marks on watchers", { true: "shown", false: "not shown" }],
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
      settings[key] = v === "true" ? true : v === "false" ? false : v;
      select.blur();
    };
    row.append(select);
  } else {
    const range = Object.assign(document.createElement("input"), { type: "range", min: a, max: b, step });
    range.value = settings[key];
    const out = document.createElement("output");
    const show = () => (out.textContent = `${settings[key]} ${unit}`);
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
  const url = new URL(location.href);
  url.searchParams.set("variant", v);
  try { history.replaceState(null, "", url); } catch { /* a file opened in a sandbox */ }
  $("#about").innerHTML = VARIANTS[v].about;
  $("#switcher").replaceChildren(...Object.entries(VARIANTS).map(([k, { name }], i) => {
    const b = document.createElement("button");
    b.textContent = `${i + 1}  ${name}`;
    b.className = k === v ? "on" : "";
    b.onclick = () => { setVariant(k); b.blur(); };
    return b;
  }));
}
let messageTimer;
function showMessage(text) {
  $("#message").textContent = text;
  $("#message").style.opacity = 1;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => ($("#message").style.opacity = 0), 3000);
}

// ---- Scene
let sim = createSimulation(settings);
const canvas = $("canvas");
const night = createNightView(canvas);
const { scene } = night;
const gameCamera = createGameCamera();
scene.add(new HemisphereLight(0xa9c4e0, 0x3a322a, 0.8));
const siren = new PointLight(0xff2010, 0, 14, 1.2);
siren.position.set(-3.45, 3.2, 0.6);
scene.add(siren);

const LOOKS = {
  wall: [0x6b737b, 0.8, 0.1], door: [0xc4622d, 0.5, 0.4], metal: [0x4d565f, 0.6, 0.4],
  platform: [0x59646e, 0.7, 0.3], ramp: [0x59646e, 0.7, 0.3], glass: [0x8fd8ff, 0.1, 0.1],
};
const FLOOR_LOOKS = { carpet: 0x5a2f3a, grating: 0x9aa4ad };
for (const f of FLOORS) {
  const w = f.x1 - f.x0;
  const d = f.z1 - f.z0;
  const mesh = new Mesh(new PlaneGeometry(w, d), new MeshStandardMaterial({ color: FLOOR_LOOKS[f.type], roughness: 0.95 }));
  if (f.type === "grating")
    mesh.material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace("void main() {", "varying vec2 gratePlace; void main() { gratePlace = position.xy;");
      shader.fragmentShader = shader.fragmentShader.replace("void main() {", "varying vec2 gratePlace; void main() { vec2 grate = fract(gratePlace * 5.); if (grate.x > .25 && grate.y > .25) discard;");
    };
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((f.x0 + f.x1) / 2, 0.015, (f.z0 + f.z1) / 2);
  mesh.receiveShadow = true;
  scene.add(mesh);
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
  if (o.look === "crate") {
    const model = crateFile.scene.clone(true);
    model.traverse((m) => {
      if (!m.isMesh) return;
      m.material = m.material.clone();
      m.castShadow = m.receiveShadow = true;
      materials.push(m.material);
    });
    const s = new Box3().setFromObject(model).getSize(new Vector3());
    model.scale.multiply(new Vector3(size[0] / s.x, size[1] / s.y, size[2] / s.z));
    model.position.y -= 0.6;
    group.add(model);
  } else {
    const [color, roughness, metalness] = LOOKS[o.look] ?? [o.colour, 0.4, 0];
    const mesh = new Mesh(o.ramp ? rampGeometry(...size) : new BoxGeometry(...size), new MeshStandardMaterial({ color, roughness, metalness }));
    mesh.castShadow = mesh.receiveShadow = o.look !== "glass";
    if (o.look === "card") mesh.material.emissive.set(0xff3b30).multiplyScalar(1.5);
    materials.push(mesh.material);
    group.add(mesh);
  }
  Object.assign(group.userData, { materials, cover: 0, solid: o.look === "glass" ? 0.25 : 1, width: size[0] });
  scene.add(group);
  views.set(o.id, group);
}
function buildViews() {
  for (const g of views.values()) scene.remove(g);
  views.clear();
  sim.objects.forEach(makeView);
}
buildViews();

/** The android's model, for the android itself and, tinted, for guards. No crouching clip exists, so joints are bent. */
function createFigure(tint) {
  const body = clone(androidFile.scene);
  const mixer = new AnimationMixer(body);
  const clips = Object.fromEntries(androidFile.animations.map((c) => [c.name, mixer.clipAction(c)]));
  const bones = {};
  body.traverse((m) => {
    if (m.isBone) bones[m.name] = m;
    if (!m.isMesh) return;
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    if (tint) { m.material = m.material.clone(); m.material.color.set(tint); }
  });
  const rest = new Map(Object.values(bones).map((b) => [b, b.quaternion.clone()]));
  scene.add(body);
  let crouch = 0;
  return (p, angle, { speed, distance, grounded = true, crouching = false }) => {
    body.position.set(p.x, p.y, p.z);
    body.rotation.y = angle;
    const name = speed > 0.1 || !grounded ? (speed > 3 || !grounded ? "run" : "walk") : null;
    for (const [n, a] of Object.entries(clips)) n === name ? a.play() : a.stop();
    if (name) {
      const length = clips[name].getClip().duration;
      mixer.setTime((grounded ? distance / (name === "walk" ? 1.5 : 5.4) : 0.15) % length);
    } else for (const [b, q] of rest) b.quaternion.copy(q);
    crouch += ((crouching ? 1 : 0) - crouch) * 0.2;
    if (crouch < 0.01) return;
    const right = new Vector3(1, 0, 0).applyAxisAngle(new Vector3(0, 1, 0), angle);
    for (const [bone, by] of [["LeftUpLeg", -1.35], ["RightUpLeg", -1.35], ["LeftLeg", 2.2], ["RightLeg", 2.2], ["LeftFoot", -0.85], ["RightFoot", -0.85], ["Spine", 0.75], ["Head", -0.5]]) {
      const b = bones[bone];
      b.updateWorldMatrix(true, false);
      const q = b.parent.getWorldQuaternion(b.quaternion.clone()).invert();
      b.quaternion.premultiply(b.quaternion.clone().setFromAxisAngle(right.clone().applyQuaternion(q), by * crouch));
    }
    body.updateMatrixWorld(true);
    const foot = Math.min(...[bones.LeftToeBase, bones.RightToeBase].map((b) => b.getWorldPosition(new Vector3()).y));
    body.position.y -= Math.max(0, foot - p.y - 0.05) * crouch;
  };
}
const android = createFigure();

// ---- Watchers: their bodies, fields, lamps and marks
const CALM = new Color(0x3aa8ff);
const GLIMPSED = new Color(0xffc21a);
const NOTICED = new Color(0xff2a18);
const RAYS = 140;
const RINGS = 90;
function createField() {
  const g = new BufferGeometry();
  const count = (RAYS + 1) * (RINGS + 1);
  g.setAttribute("position", new Float32BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute("seen", new Float32BufferAttribute(new Float32Array(count * 3), 3)); // standing, crouching, distance
  const index = [];
  for (let i = 0; i < RAYS; i++)
    for (let k = 0; k < RINGS; k++) {
      const a = i * (RINGS + 1) + k;
      const b = a + RINGS + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  g.setIndex(index);
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: { base: { value: new Color() }, filling: { value: GLIMPSED }, front: { value: 0 }, strength: { value: 1 } },
    vertexShader: "attribute vec3 seen; varying vec3 vSeen; varying vec3 vPlace; void main() { vSeen = seen; vPlace = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }",
    fragmentShader: `uniform vec3 base; uniform vec3 filling; uniform float front; uniform float strength; varying vec3 vSeen; varying vec3 vPlace;
      void main() {
        vec3 up = normalize(cross(dFdx(vPlace), dFdy(vPlace)));
        if (abs(up.y) < .6) discard; // the sides of crates and platforms
        float standing = smoothstep(.4, .6, vSeen.x);
        float crouching = smoothstep(.4, .6, vSeen.y);
        float stripe = smoothstep(.45, .55, abs(fract((vPlace.x - vPlace.z) * 2.2) - .5) * 2.);
        float alpha = max(crouching * .42, standing * (.08 + .3 * stripe));
        vec3 colour = vSeen.z < front ? filling : base;
        if (alpha < .01) discard;
        gl_FragColor = vec4(colour, alpha * strength);
      }`,
  });
  const mesh = new Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  scene.add(mesh);
  return mesh;
}
function updateField(mesh, w) {
  const place = mesh.geometry.attributes.position;
  const seen = mesh.geometry.attributes.seen;
  const range = w.range * settings.range;
  let half = ((w.angle * settings.angle) / 2) * (Math.PI / 180);
  if (settings.shape === "cone") {
    const k = Math.sin(half) / Math.cos(w.tilt);
    half = k >= 1 ? Math.PI : Math.asin(k) * 1.02;
  }
  const eyeY = w.ground + w.eyeHeight;
  const standing = bodyPoints(settings, false);
  const crouching = bodyPoints(settings, true);
  for (let i = 0; i <= RAYS; i++) {
    const turn = -half * 0.999 + (2 * half * 0.999 * i) / RAYS;
    const angle = w.turn + turn;
    const list = crossings(sim.objects, w, angle, range);
    for (let k = 0; k <= RINGS; k++) {
      const d = 0.02 + ((range - 0.02) * k) / RINGS;
      let y = 0;
      let inside = false;
      for (const c of list) {
        if (d < c.t0 || d > c.t1) continue;
        if (!c.o.walkable) inside = true;
        else y = Math.max(y, c.h0 + ((c.h1 - c.h0) * (d - c.t0)) / (c.t1 - c.t0));
      }
      const visible = (h) => inField(w, settings, d, turn, y + h - eyeY) && lineFree(list, eyeY, d, y + h);
      const n = i * (RINGS + 1) + k;
      place.setXYZ(n, w.x + Math.sin(angle) * d, y + 0.03, w.z + Math.cos(angle) * d);
      seen.setXYZ(n, !inside && standing.some(visible) ? 1 : 0, !inside && crouching.some(visible) ? 1 : 0, d);
    }
  }
  place.needsUpdate = seen.needsUpdate = true;
}
const watcherViews = sim.watchers.map((w) => {
  const view = { field: createField(), shown: 0 };
  if (w.kind === "guard") view.figure = createFigure(0xb0503c);
  else {
    view.head = new Group();
    const mesh = new Mesh(new BoxGeometry(0.28, 0.24, 0.5), new MeshStandardMaterial({ color: 0xc9d2da, roughness: 0.4, metalness: 0.3 }));
    view.lens = new Mesh(new SphereGeometry(0.1, 16, 12), new MeshStandardMaterial({ color: 0, emissiveIntensity: 3 }));
    view.lens.position.z = 0.27;
    view.head.add(mesh, view.lens);
    view.head.rotation.order = "YXZ";
    scene.add(view.head);
  }
  view.lamp = new SpotLight(0xffffff, 0, 10, 0.5, 0.15, 0.6);
  view.lamp.castShadow = true;
  view.lamp.shadow.mapSize.set(1024, 1024);
  view.lamp.shadow.camera.near = 0.1;
  view.lamp.shadow.bias = -0.002;
  scene.add(view.lamp, view.lamp.target);
  view.mark = document.createElement("div");
  view.mark.className = "mark";
  view.mark.append(document.createElement("span"));
  $("#marks").append(view.mark);
  return view;
});
const noiseRings = Array.from({ length: 4 }, () => {
  const m = new Mesh(new RingGeometry(0.985, 1, 96), new MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  scene.add(m);
  return m;
});

function fit() {
  night.setSize(innerWidth, innerHeight);
  gameCamera.fit(innerWidth / innerHeight, VIEW_HEIGHT);
}
addEventListener("resize", fit);
fit();

// ---- Input
const held = new Set();
let jump = false;
let fieldsOn = true;
const mouse = { x: -999, y: -999 };
const DIRECTIONS = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
  held.add(e.code);
  if (e.repeat) return;
  if (e.code === "Space") jump = true;
  if (e.code === "KeyC") sim.s.crouching = !sim.s.crouching;
  if (e.code === "KeyF" && variant === "A") { fieldsOn = !fieldsOn; showMessage(`Fields of view: ${fieldsOn ? "shown" : "hidden"}`); }
  if (e.code === "KeyH") for (const q of ["#intro", "#options"]) $(q).hidden = !$(q).hidden;
  if (e.code === "KeyR") { sim = createSimulation(settings); buildViews(); }
  const n = "123".indexOf(e.key);
  if (n >= 0) setVariant("ABC"[n]);
});
addEventListener("keyup", (e) => held.delete(e.code));
addEventListener("blur", () => held.clear());
addEventListener("mousemove", (e) => Object.assign(mouse, e.target === canvas ? { x: e.clientX, y: e.clientY } : { x: -999, y: -999 }));
function screenOf({ x, y, z }) {
  const v = new Vector3(x, y, z).project(gameCamera.camera);
  return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
}

// ---- Drawing
function drawWatcher(w, view) {
  const colour = w.state === "noticed" ? NOTICED : w.front > 0 ? GLIMPSED : CALM;
  const eyeY = w.ground + w.eyeHeight;
  view.figure?.({ x: w.x, y: w.ground, z: w.z }, w.turn, w);
  if (view.head) {
    view.head.position.set(w.x, eyeY, w.z);
    view.head.rotation.set(w.tilt, w.turn, 0);
    view.lens.material.emissive.copy(colour);
  }
  const at = screenOf({ x: w.x, y: eyeY + 0.55, z: w.z });
  const body = screenOf({ x: w.x, y: eyeY - 0.4, z: w.z });
  const pointed = Math.hypot(body.x - mouse.x, body.y - mouse.y) < 55;
  const show = (variant === "A" && fieldsOn) || held.has("KeyQ") || (variant === "C" && (pointed || w.front > 0 || w.state === "noticed"));
  view.shown += ((show ? 1 : 0) - view.shown) * 0.25;
  view.field.visible = view.shown > 0.02;
  if (view.field.visible) {
    updateField(view.field, w);
    const u = view.field.material.uniforms;
    u.base.value.copy(w.state === "noticed" ? NOTICED : CALM);
    u.front.value = w.state === "noticed" ? 0 : w.front;
    u.strength.value = view.shown;
  }
  const { lamp } = view;
  lamp.intensity = variant === "B" ? 30 : 0;
  const range = w.range * settings.range;
  const ahead = { x: Math.sin(w.turn), z: Math.cos(w.turn) };
  lamp.color.copy(w.state === "noticed" ? NOTICED : w.front > 0 ? GLIMPSED : new Color(0xd8ecff));
  lamp.distance = range * 1.15;
  lamp.angle = Math.min(1.5, ((w.angle * settings.angle) / 2) * (Math.PI / 180));
  lamp.position.set(w.x + ahead.x * 0.42, eyeY, w.z + ahead.z * 0.42);
  lamp.target.position.set(w.x + ahead.x * 5, eyeY - Math.tan(w.tilt) * 5, w.z + ahead.z * 5);

  // Marks stay at the edge of the screen if the watcher is outside.
  const { mark } = view;
  const active = w.front > 0 || w.state === "noticed" || w.heard || w.busy === "search";
  mark.hidden = !settings.marks || !active;
  if (mark.hidden) return;
  mark.style.left = `${Math.min(innerWidth - 24, Math.max(24, at.x))}px`;
  mark.style.top = `${Math.min(innerHeight - 24, Math.max(24, at.y))}px`;
  const d = Math.max(0.5, Math.hypot(sim.s.x - w.x, sim.s.z - w.z));
  const noticed = w.state === "noticed";
  const part = noticed ? 1 - w.unseen / settings.lost : Math.min(1, w.front / d);
  const css = noticed ? "#ff3a28" : "#ffc21a";
  mark.style.background = `conic-gradient(${css} ${part * 360}deg, #ffffff2a 0)`;
  mark.firstChild.textContent = noticed ? "!" : "?";
  mark.firstChild.style.color = css;
}
function draw(before, k) {
  const { s } = sim;
  const mix = (a) => before[a] + (s[a] - before[a]) * k;
  const p = { x: mix("x"), y: mix("y"), z: mix("z") };
  android(p, Math.atan2(s.facing.x, s.facing.z), s);
  gameCamera.follow(p);
  for (const o of sim.objects) {
    const g = views.get(o.id);
    const b = o.box;
    g.visible = !o.gone;
    g.position.set((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
    if (o.id === "door") {
      g.scale.x = Math.max(0.01, (b.x1 - b.x0) / g.userData.width);
      g.userData.materials[0].emissive.set(o.locked ? 0x8a0a00 : 0);
    }
    const covers = o.blocks && [0.15, 0.9, 1.7].some((h) =>
      hitBox({ x: p.x, y: p.y + h * (s.crouching ? 0.6 : 1), z: p.z }, { x: 30, y: 30, z: 30 }, b) !== null);
    g.userData.cover += ((covers ? 1 : 0) - g.userData.cover) * 0.15;
    const opacity = g.userData.solid * (1 - g.userData.cover * 0.78);
    for (const m of g.userData.materials) {
      if (m.transparent !== opacity < 0.98) { m.transparent = opacity < 0.98; m.needsUpdate = true; }
      m.opacity = opacity;
      m.depthWrite = opacity > 0.5;
    }
  }
  sim.watchers.forEach((w, i) => drawWatcher(w, watcherViews[i]));
  noiseRings.forEach((m, i) => {
    const n = settings.rings && s.noises.at(-1 - i);
    m.visible = Boolean(n);
    if (!n) return;
    m.position.set(n.x, n.y + 0.05, n.z);
    m.scale.setScalar(n.reach * Math.min(1, 0.4 + n.age * 4));
    m.material.opacity = 0.7 * (1 - n.age / 0.5);
  });
  siren.intensity = s.alarm && s.time % 0.8 < 0.4 ? 60 : 0;
  night.draw(gameCamera.camera);
}
let drawnLog;
function drawState() {
  const { s } = sim;
  const how = s.climb ? "climbing" : !s.grounded ? "in the air" : s.speed < 0.1 ? "standing still" : s.speed > 3 ? "running" : "walking";
  const text = `Android: ${s.crouching ? "crouching, " : ""}${how}
${sim.watchers.map((w) => `${w.name}: ${w.doing}`).join("\n")}
Alarm: ${s.alarm ? "on, door locked" : "off"}
Noticed so far: ${s.noticedCount} times${s.card ? "\nCarrying the key card" : ""}`;
  if ($("#state").textContent !== text) $("#state").textContent = text;
  if (drawnLog === s.log[0]) return;
  drawnLog = s.log[0];
  $("#log").innerHTML = s.log.slice(0, 6).map((e) => `<div><i>${e.time.toFixed(1)} s</i> ${e.sender}: <b>${e.name}</b> <i>${e.data}</i></div>`).join("");
}

let last;
let pending = 0;
let before = { x: sim.s.x, y: sim.s.y, z: sim.s.z };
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
    sim.step({ x: x + y, z: y - x, run: held.has("ShiftLeft") || held.has("ShiftRight"), jump });
    jump = false;
    if (sim.s.messages.length) { showMessage(sim.s.messages.at(-1)); sim.s.messages.length = 0; }
  }
  draw(before, pending / DT);
  drawState();
  requestAnimationFrame(frame);
}
window.proto = { get sim() { return sim; }, settings, defaults, updateField, watcherViews };
setVariant(variant);
$("#loading").remove();
requestAnimationFrame(frame);
}
void main();
