// PROTOTYPE. The 3D view: draws a list of objects, and knows nothing about editing.
import {
  AnimationMixer, Box3, BoxGeometry, BufferGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide, EdgesGeometry, Float32BufferAttribute,
  Group, HemisphereLight, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, PCFShadowMap, Plane,
  PlaneGeometry, PointLight, Raycaster, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { FLOORS, MODELS } from "./mission.js";
import { boxesOf, crossings, groundAt, lineFree, partPlace, rad } from "./geometry.js";
import { eyeOf } from "./play.js";

const files = {};
export async function loadModels() {
  await Promise.all(Object.entries(window.MODELS).map(async ([name, base64]) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    files[name] = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes.buffer, "");
  }));
}
function rampGeometry(w, h, d) {
  const g = new BufferGeometry();
  const [a, b, c, e, f, k] = [[-w / 2, -h / 2, d / 2], [w / 2, -h / 2, d / 2], [w / 2, h / 2, d / 2], [-w / 2, -h / 2, -d / 2], [w / 2, -h / 2, -d / 2], [w / 2, h / 2, -d / 2]];
  g.setAttribute("position", new Float32BufferAttribute([a, b, c, e, k, f, a, c, k, a, k, e, b, f, k, b, k, c, a, e, f, a, f, b].flat(), 3));
  g.computeVertexNormals();
  return g;
}
function makeModel(name, tint) {
  const m = MODELS[name];
  const group = new Group();
  if (m.glb) {
    const body = clone(files[m.glb].scene);
    body.traverse((x) => {
      if (!x.isMesh) return;
      x.castShadow = x.receiveShadow = true;
      x.frustumCulled = false;
      if (tint) { x.material = x.material.clone(); x.material.color.set(tint); }
    });
    if (m.glb === "crate") {
      const s = new Box3().setFromObject(body).getSize(new Vector3());
      body.scale.multiply(new Vector3(m.size[0] / s.x, m.size[1] / s.y, m.size[2] / s.z));
    } else {
      group.userData.mixer = new AnimationMixer(body);
      group.userData.clips = Object.fromEntries(files[m.glb].animations.map((c) => [c.name, group.userData.mixer.clipAction(c)]));
      group.userData.rest = [];
      body.traverse((b) => b.isBone && group.userData.rest.push([b, b.quaternion.clone(), b.position.clone()]));
    }
    group.add(body);
    return group;
  }
  const material = new MeshStandardMaterial({ color: m.colour, roughness: 0.65, metalness: 0.2 });
  if (m.glow) material.emissive.set(m.colour).multiplyScalar(0.6);
  const mesh = new Mesh(m.ramp ? rampGeometry(...m.size) : new BoxGeometry(...m.size), material);
  mesh.position.y = m.size[1] / 2;
  mesh.castShadow = mesh.receiveShadow = true;
  group.userData.material = material;
  group.userData.colour = new Color(m.glow ? m.colour : 0);
  group.add(mesh);
  return group;
}
function makeObject(def, { boxes = false } = {}) {
  const group = new Group();
  group.userData.parts = {};
  for (const part of def.parts) {
    const g = part.model ? makeModel(part.model, part.tint) : new Group();
    if (def.invisible === "flag") {
      const pole = new Mesh(new BoxGeometry(0.05, 1, 0.05), new MeshBasicMaterial({ color: 0x66e0a3 }));
      const flag = new Mesh(new BoxGeometry(0.4, 0.25, 0.03), pole.material);
      pole.position.y = 0.5; flag.position.set(0.2, 0.9, 0);
      g.add(pole, flag);
      g.userData.onlyEditor = true;
    }
    if (def.invisible === "area" || boxes)
      for (const [x, y, z, w, h, d] of part.boxes) {
        const shape = new BoxGeometry(w, h, d);
        const colour = def.invisible === "area" ? 0x66e0a3 : 0xffd24a;
        const box = new Mesh(shape, new MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.12, depthWrite: false }));
        box.add(new LineSegments(new EdgesGeometry(shape), new LineBasicMaterial({ color: colour })));
        box.position.set(x, y, z);
        g.add(box);
        g.userData.onlyEditor = !boxes;
      }
    group.userData.parts[part.name] = g;
    group.add(g);
  }
  return group;
}
function placeParts(group, o, def) {
  for (const part of def.parts) {
    const g = group.userData.parts[part.name], p = partPlace(o, part);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = rad(p.turn);
    const light = o.lights?.[part.name];
    if (g.userData.material) g.userData.material.emissive.copy(light ? new Color(light).multiplyScalar(1.6) : g.userData.colour);
  }
}
const addLights = (scene) => {
  const sky = new HemisphereLight(0xffffff, 0x3a322a, 1);
  const sun = new DirectionalLight(0xffffff, 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, far: 60 });
  sun.shadow.bias = -0.0005;
  scene.add(sky, sun, sun.target);
  return { sky, sun };
};
function aim(camera, { x, z, yaw, pitch, height }, aspect, y = 0.8) {
  const a = rad(yaw), p = rad(pitch);
  Object.assign(camera, { top: height / 2, bottom: -height / 2, right: (height / 2) * aspect, left: (-height / 2) * aspect, near: 0.1, far: 140 });
  camera.position.set(x + Math.cos(p) * Math.sin(a) * 50, y + Math.sin(p) * 50, z + Math.cos(p) * Math.cos(a) * 50);
  camera.up.set(-Math.sin(p) * Math.sin(a), Math.cos(p), -Math.sin(p) * Math.cos(a));
  camera.lookAt(x, y, z);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

const RAYS = 72, RINGS = 48;
function makeField() {
  const g = new BufferGeometry();
  const n = (RAYS + 1) * (RINGS + 1);
  g.setAttribute("position", new Float32BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute("color", new Float32BufferAttribute(new Float32Array(n * 4), 4));
  const index = [];
  for (let i = 0; i < RAYS; i++) for (let k = 0; k < RINGS; k++) { const a = i * (RINGS + 1) + k, b = a + RINGS + 1; index.push(a, a + 1, b, b, a + 1, b + 1); }
  g.setIndex(index);
  const mesh = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
  // Leaves out the sides of crates and platforms, which connect floor and top.
  mesh.material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("void main() {", "varying vec3 fieldPlace; void main() { fieldPlace = position;");
    s.fragmentShader = s.fragmentShader.replace("void main() {", "varying vec3 fieldPlace; void main() { if (abs(normalize(cross(dFdx(fieldPlace), dFdy(fieldPlace))).y) < .6) discard;");
  };
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}
function shapeField(mesh, o, def, boxes) {
  const v = o.values, eye = eyeOf(o, def, v);
  const half = rad(v.viewAngle) / 2;
  const key = JSON.stringify([eye, v.viewRange, half, o.front, o.state, boxes.length, boxes.reduce((n, b) => n + b.x * 3 + b.z * 7 + b.a + b.y1, 0)]);
  if (mesh.userData.key === key) return;
  mesh.userData.key = key;
  const p = mesh.geometry.attributes.position, c = mesh.geometry.attributes.color;
  const colours = { calm: [0.15, 0.55, 1], rising: [1, 0.75, 0.1], noticed: [1, 0.15, 0.08] };
  const tops = boxes.filter((b) => b.part.walkable);
  for (let i = 0; i <= RAYS; i++) {
    const a = eye.a - half + (2 * half * i) / RAYS;
    const list = crossings(boxes, eye.x, eye.z, a, v.viewRange);
    for (let k = 0; k <= RINGS; k++) {
      const d = Math.max(0.05, (v.viewRange * k) / RINGS), n = i * (RINGS + 1) + k;
      const x = eye.x + Math.sin(a) * d, z = eye.z + Math.cos(a) * d;
      const y = groundAt(tops, x, z);
      const sees = (h) => lineFree(list, eye.y, d, y + h);
      const crouching = sees(1.05) || sees(0.7), standing = crouching || sees(1.7) || sees(1.1);
      const striped = Math.abs((((x - z) * 2) % 1 + 1) % 1 - 0.5) > 0.2;
      p.setXYZ(n, x, y + 0.03, z);
      const colour = o.state === "noticed" ? colours.noticed : d < (o.front ?? 0) ? colours.rising : colours.calm;
      c.setXYZW(n, ...colour, crouching ? 0.38 : standing ? (striped ? 0.28 : 0.06) : 0);
    }
  }
  p.needsUpdate = c.needsUpdate = true;
}

export function createView(canvas) {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  const scene = new Scene();
  scene.background = new Color(0x0b1016);
  const { sky, sun } = addLights(scene);
  const siren = new PointLight(0xff2010, 0, 12, 1.2);
  scene.add(siren);
  const camera = new OrthographicCamera();
  const look = { x: 0, z: 0, yaw: 45, pitch: 35.26, height: 15 };
  const world = new Group(), ghosts = new Group(), fields = new Group(), grid = new Group();
  scene.add(world, ghosts, fields, grid);
  const floorCanvas = document.createElement("canvas");
  const floorTexture = new CanvasTexture(floorCanvas);
  floorTexture.colorSpace = SRGBColorSpace;
  const floor = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial({ map: floorTexture, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  let floorKey = "", gridKey = "";
  const size = { w: 1, h: 1 };
  const groups = new Map(), fieldMeshes = new Map();

  function drawFloor(m) {
    const key = JSON.stringify([m.floor, m.size]), X = m.size.x1 - m.size.x0, Z = m.size.z1 - m.size.z0;
    if (key === floorKey) return;
    floorKey = key;
    const T = 48, c = floorCanvas.getContext("2d");
    Object.assign(floorCanvas, { width: X * T, height: Z * T });
    for (let i = 0; i < X; i++) for (let k = 0; k < Z; k++) {
      const tile = m.floor.tiles[`${i + m.size.x0},${k + m.size.z0}`] ?? { type: m.floor.basic, turn: 0 };
      c.save();
      c.translate((i + 0.5) * T, (k + 0.5) * T);
      c.rotate(rad(tile.turn));
      c.fillStyle = FLOORS[tile.type].colour;
      c.fillRect(-T / 2, -T / 2, T, T);
      c.strokeStyle = "#0006";
      c.lineWidth = 1.5;
      if (tile.type === "plate") c.strokeRect(-T / 2, -T / 2, T, T);
      if (tile.type === "grating") { c.lineWidth = 3; for (let x = -20; x <= 20; x += 8) { c.beginPath(); c.moveTo(x, -T / 2); c.lineTo(x, T / 2); c.stroke(); } }
      if (tile.type === "hazard") { c.fillStyle = "#d8a01c"; for (let x = -T / 2; x < T / 2; x += 16) c.fillRect(x, -T / 2, 8, T); }
      c.restore();
    }
    floorTexture.dispose();
    floorTexture.needsUpdate = true;
    floor.scale.set(X, Z, 1);
    floor.position.set(m.size.x0 + X / 2, 0, m.size.z0 + Z / 2);
    const far = Math.hypot(X, Z) / 2 + 4;
    Object.assign(sun.shadow.camera, { left: -far, right: far, top: far, bottom: -far, far: 200 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.target.position.copy(floor.position);
  }
  function drawGrid(m, step) {
    const key = `${step} ${Object.values(m.size)}`;
    if (key === gridKey) return;
    gridKey = key;
    grid.clear();
    if (!step) return;
    const points = [], M = 4, x0 = m.size.x0 - M, x1 = m.size.x1 + M, z0 = m.size.z0 - M, z1 = m.size.z1 + M; // a little beyond the edge, where the Mission can grow
    for (let x = x0; x <= x1; x += step) points.push(x, 0.012, z0, x, 0.012, z1);
    for (let z = z0; z <= z1; z += step) points.push(x0, 0.012, z, x1, 0.012, z);
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(points, 3));
    grid.add(new LineSegments(g, new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1 })));
  }
  const ray = new Raycaster();
  const point = (px, py) => ray.setFromCamera(new Vector2((px / size.w) * 2 - 1, 1 - (py / size.h) * 2), camera);
  const v = new Vector3();
  const fading = new Map();

  return {
    look,
    aim: () => aim(camera, look, size.w / size.h),
    resize(w, h) { if (w === size.w && h === size.h) return; Object.assign(size, { w, h }); renderer.setSize(w, h, false); },
    /** objects: instances, or objects of a run. options: playing, hidden ids, watchers to show, game light, grid, fade */
    draw(mission, objects, o) {
      drawFloor(mission);
      drawGrid(mission, o.grid);
      const keys = {};
      const seen = new Set();
      let alarm = null;
      const all = [];
      for (const x of objects) {
        const def = mission.definitions[x.def];
        if (!def || x.gone || x.holder) continue;
        keys[x.def] ??= JSON.stringify([def.parts, def.invisible]);
        let g = groups.get(x.id);
        if (g?.userData.key !== keys[x.def]) {
          if (g) world.remove(g);
          g = makeObject(def);
          g.userData.key = keys[x.def];
          g.traverse((c) => (c.userData.id = x.id));
          groups.set(x.id, g);
          world.add(g);
        }
        seen.add(x.id);
        placeParts(g, x, def);
        g.visible = !(o.playing && def.invisible);
        for (const part of def.parts) {
          const at = x.lights?.[part.name];
          if (at === "red") alarm = partPlace(x, part);
          const { mixer, clips, rest } = g.userData.parts[part.name].userData;
          if (!mixer) continue;
          const name = x.speed > 0.1 ? (x.speed > 3 ? "run" : "walk") : null;
          for (const [n, a] of Object.entries(clips)) n === name ? a.play() : a.stop();
          if (name) mixer.setTime((x.distance / (name === "walk" ? 1.5 : 5.4)) % clips[name].getClip().duration);
          else for (const [b, q, at] of rest) { b.quaternion.copy(q); b.position.copy(at); }
          g.scale.y = o.crouching && x.def === "android" ? 0.65 : 1;
        }
        all.push(...boxesOf(x, def));
      }
      for (const [id, g] of groups) if (!seen.has(id)) { world.remove(g); groups.delete(id); }
      // Whatever covers a place fades: the android while playing, in the editor what the author hides.
      for (const [id, g] of groups) {
        const low = o.faded?.has(id) ? 0.18 : 1;
        if ((fading.get(id) ?? 1) === low) continue;
        fading.set(id, low);
        g.traverse((c) => { if (c.isMesh && !c.userData.area) { if (!c.userData.own) { c.material = c.material.clone(); c.userData.own = true; } c.material.transparent = low < 1; c.material.opacity = low; c.material.needsUpdate = true; } });
        for (const p of Object.values(g.userData.parts)) if (p.userData.material) p.userData.material = p.children[0].material;
      }
      siren.intensity = alarm ? 30 : 0;
      if (alarm) siren.position.set(alarm.x, alarm.y, alarm.z);
      const wanted = new Set();
      for (const x of objects) {
        const def = mission.definitions[x.def];
        if (!def?.watcher || !o.watchers?.has(x.id)) continue;
        wanted.add(x.id);
        let f = fieldMeshes.get(x.id);
        if (!f) { f = makeField(); fieldMeshes.set(x.id, f); fields.add(f); }
        shapeField(f, x.sees === undefined ? { ...x, values: { ...Object.fromEntries(def.properties.map((p) => [p.name, p.default])), ...x.values } } : x, def, all);
      }
      for (const [id, f] of fieldMeshes) if (!wanted.has(id)) { fields.remove(f); f.geometry.dispose(); fieldMeshes.delete(id); }
      const l = mission.light;
      sky.intensity = o.gameLight ? l.ambient : 1.6;
      sky.color.set(o.gameLight ? l.ambientColour : "#ffffff");
      sun.intensity = o.gameLight ? l.main : 2.4;
      sun.color.set(o.gameLight ? l.mainColour : "#ffffff");
      const a = o.gameLight ? rad(l.angle) : 0.9;
      sun.position.set(Math.cos(a) * 42, 60, Math.sin(a) * 42).add(sun.target.position);
      aim(camera, look, size.w / size.h);
      renderer.render(scene, camera);
    },
    /** Transparent previews while placing: [{ def, x, y, z, turn }] */
    ghosts(mission, list) {
      const key = JSON.stringify(list.map((g) => g.def));
      if (ghosts.userData.key !== key) {
        ghosts.clear();
        ghosts.userData.key = key;
        for (const g of list) {
          const made = makeObject(mission.definitions[g.def]);
          made.traverse((c) => { if (c.isMesh) { c.material = c.material.clone(); c.material.transparent = true; c.material.opacity = 0.55; c.castShadow = false; } });
          ghosts.add(made);
        }
      }
      list.forEach((g, i) => placeParts(ghosts.children[i], g, mission.definitions[g.def]));
    },
    /** What is under the pointer: the first object that is not left out, with the spot. */
    hit(px, py, leaveOut) {
      point(px, py);
      for (const h of ray.intersectObjects(world.children, true)) {
        const id = h.object.userData.id;
        if (!id || h.object.isLineSegments || leaveOut?.(id)) continue;
        return { id, x: h.point.x, y: h.point.y, z: h.point.z, top: h.face && h.face.normal.y > 0.6 };
      }
      return null;
    },
    /** The spot at a height under the pointer. */
    spot(px, py, y = 0) { point(px, py); return ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -y), v) ? { x: v.x, y, z: v.z } : { x: 0, y, z: 0 }; },
    toScreen(x, y, z) { v.set(x, y, z).project(camera); return [((v.x + 1) / 2) * size.w, ((1 - v.y) / 2) * size.h]; },
    /** Objects between the camera and a place. */
    covering(x, y, z) {
      const from = new Vector3(x, y, z);
      ray.set(from, camera.getWorldDirection(new Vector3()).negate());
      return new Set(ray.intersectObjects(world.children, true).map((h) => h.object.userData.id).filter(Boolean));
    },
  };
}

/** Small pictures for the catalog, and the turning preview in the editor for Object Definitions. */
export function createPreview(canvas = document.createElement("canvas")) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  const scene = new Scene();
  const { sun } = addLights(scene);
  sun.castShadow = false;
  sun.position.set(6, 9, 10);
  const camera = new OrthographicCamera();
  let shown = null;
  return {
    canvas,
    draw(def, w, h, yaw, boxes) {
      if (shown) scene.remove(shown);
      shown = makeObject(def, { boxes });
      placeParts(shown, { x: 0, y: 0, z: 0, turn: 0 }, def);
      scene.add(shown);
      const b = new Box3().setFromObject(shown), s = b.getSize(new Vector3()), c = b.getCenter(new Vector3());
      if (renderer.domElement.width !== w || renderer.domElement.height !== h) renderer.setSize(w, h, false);
      aim(camera, { x: c.x, z: c.z, yaw, pitch: 25, height: Math.max(0.6, s.y * 1.25, (Math.hypot(s.x, s.z) * 1.25 * h) / w) }, w / h, c.y);
      renderer.render(scene, camera);
    },
  };
}
