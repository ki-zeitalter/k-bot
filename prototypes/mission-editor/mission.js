// PROTOTYPE for "What does the Mission Editor look like?" (#164). Throwaway.
// The Mission as plain data, and what the game would bring along. Lengths in metres.
export const FLOORS = {
  plate: { title: "Metal plate", colour: "#39434c", factor: 1 },
  carpet: { title: "Carpet", colour: "#5a2f3a", factor: 0.35 },
  grating: { title: "Grating", colour: "#7d8890", factor: 1.6 },
  hazard: { title: "Hazard stripes", colour: "#4a463a", factor: 1 },
};
/** Models: two real ones, the others are stand-ins made of a box. */
export const MODELS = {
  android: { title: "Android", size: [0.7, 1.85, 0.5], glb: "android" },
  "supply-crate": { title: "Supply crate", size: [1.1, 1.2, 1.1], glb: "crate" },
  "wall-2m": { title: "Wall, 2 m", size: [2, 2.8, 0.2], colour: 0x6b737b },
  "low-wall": { title: "Low wall, 2 m", size: [2, 1.3, 0.2], colour: 0x59646e },
  pillar: { title: "Pillar", size: [0.8, 2.8, 0.8], colour: 0x6b737b },
  platform: { title: "Platform", size: [2, 1, 2], colour: 0x59646e },
  ramp: { title: "Ramp", size: [2, 1, 2], colour: 0x59646e, ramp: true },
  "door-leaf": { title: "Door leaf", size: [2, 2.3, 0.12], colour: 0xc4622d },
  "button-housing": { title: "Button housing", size: [0.3, 0.4, 0.1], colour: 0x30383f },
  knob: { title: "Knob", size: [0.16, 0.16, 0.08], colour: 0xffb020 },
  card: { title: "Key card", size: [0.35, 0.05, 0.22], colour: 0xff3b30, glow: true },
  bracket: { title: "Wall bracket", size: [0.12, 0.3, 0.12], colour: 0x30383f },
  "camera-head": { title: "Camera head", size: [0.22, 0.22, 0.45], colour: 0xdfe6ec },
  "siren-housing": { title: "Siren housing", size: [0.4, 0.25, 0.2], colour: 0x30383f },
  lamp: { title: "Lamp", size: [0.25, 0.2, 0.25], colour: 0xd8d2c0 },
};
export const SOUNDS = { "door-sound": "Sliding door", landing: "Landing", "station-hum": "Station hum" };

const part = (name, model, at = [0, 0, 0], more = {}) => ({
  name, model, at, blocks: true, blocksView: true, walkable: false,
  boxes: model ? [[0, MODELS[model].size[1] / 2, 0, ...MODELS[model].size]] : [], ...more,
});
const loose = { blocks: false, blocksView: false };
const own = (name, type, value, more) => ({ name, type, default: value, ...more });
const built = (name, label, value, unit, more) => ({ name, label, type: "number", default: value, unit, builtin: true, ...more });
const watcher = (range, angle, eye) => [
  built("viewRange", "Field of View: range", range, "m"), built("viewAngle", "Field of View: width", angle, "°"),
  built("eyeHeight", "Height of the eye", eye, "m"), built("noticeTime", "Time to notice", 1.5, "s"), built("loseTime", "Time to lose", 3, "s"),
];

const DOOR = `// Opens when its opener is pressed, and closes by itself.
// An alarm closes and locks it.

on(ACTION_PERFORMED, ({ sender, action }) => {
  if (sender === self.opener && action === "press") self.call("open");
});

action("open", () => behave(open));

on("alarm", () => {
  self.setAvailable("open", false);
  behave(close);
});

on("alarm over", () => self.setAvailable("open", true));

async function open() {
  self.playSound("door-sound");
  await self.parts.leaf.moveTo({ x: 1.9 }, 1.5);
  send("opened");
  await wait(self.staysOpen);
  await close();
}

async function close() {
  await self.parts.leaf.moveTo({ x: 0 }, 1.5);
  send("closed");
}
`;
const BUTTON = `// Works only for someone who carries the right object.

action("press", ({ caller }) => {
  if (self.needs && !caller.carries(self.needs)) {
    refuse("needs the " + self.needs.name);
  }
  behave(blink);
});

async function blink() {
  self.parts.knob.light = "green";
  await wait(1);
  self.parts.knob.light = null;
}
`;
const camera = (speed) => `// Swivels from side to side. When it notices the android,
// it stops, stares and raises the alarm.

on(MISSION_STARTED, () => behave(swivel));

self.on(ANDROID_NOTICED, () => {
  behave(stare);
  send("alarm");
});

self.on(ANDROID_LOST, () => {
  send("alarm over");
  behave(swivel);
});

async function swivel() {
  self.parts.head.light = null;
  while (true) {
    await self.parts.head.turnTo(self.swivel, ${speed});
    await wait(1);
    await self.parts.head.turnTo(-self.swivel, ${speed});
    await wait(1);
  }
}

function stare() {
  self.parts.head.light = "red";
}
`;
const SIREN = `// Flashes while there is an alarm.

on("alarm", () => behave(wail));
on("alarm over", () => behave(rest));

async function wail() {
  while (true) {
    self.parts.lamp.light = "red";
    await wait(0.3);
    self.parts.lamp.light = null;
    await wait(0.3);
  }
}

function rest() {
  self.parts.lamp.light = null;
}
`;
const GUARD = `// Walks its route, looks where it hears something,
// and runs to where it last saw the android.

on(MISSION_STARTED, () => behave(patrol));

self.on(NOISE_HEARD, ({ place }) => {
  if (!self.seesAndroid) behave(() => look(place));
});

self.on(ANDROID_NOTICED, ({ android }) => behave(() => chase(android)));
self.on(ANDROID_LOST, ({ place }) => behave(() => look(place)));

async function patrol() {
  while (true) {
    for (const place of self.route) {
      await self.walkTo(place, self.speed);
      await wait(1);
    }
    await wait(0.1);
  }
}

async function chase(android) {
  while (true) {
    await self.walkTo(android, 3.5, 0.3);
    if (self.catches && self.seesAndroid && self.distanceTo(android) < 1.1) {
      mission.fail("Caught by " + self.name);
    }
    await wait(0.02);
  }
}

async function look(place) {
  await self.walkTo(place, 1.8);
  await wait(2);
  await patrol();
}
`;
const WARNING = `// My own object: a light that turns red during the alarm.

on("alarm", () => {
  log("there is an alarm");
  self.parts.lmap.light = "red";
});

on("alarm over", () => {
  self.parts.lamp.light = null;
});
`;
const AREA = `// Reports who enters, and can solve the Mission.

self.on(ENTERED, ({ who }) => {
  if (self.solvesMission && who.hasTag("android")) mission.solve();
});
`;

/** The game's ready-made Object Definitions, in their newest version. */
export const READY = {
  android: { name: "Android", group: "Characters", version: 1, game: true, character: true, parts: [part("body", "android", undefined, { boxes: [], ...loose })], code: "", properties: [
    built("walkSpeed", "Walking speed", 2, "m/s"), built("runSpeed", "Running speed", 5, "m/s"), built("reach", "Reach", 1.5, "m"), built("jumpHeight", "Jumps up to", 1.5, "m"), built("climbHeight", "Climbs up to", 2, "m")] },
  guard: { name: "Guard", group: "Characters", version: 1, character: true, watcher: true, hears: true, parts: [part("body", "android", undefined, { boxes: [], ...loose, tint: 0xd06a50 })], code: GUARD, properties: [
    own("route", "references", []), own("speed", "number", 1.4, { unit: "m/s" }), own("catches", "yes/no", true), ...watcher(8, 70, 1.65)] },
  wall: { name: "Wall", group: "Building", version: 1, row: 2, parts: [part("wall", "wall-2m")], properties: [], code: "" },
  lowwall: { name: "Low wall", group: "Building", version: 1, row: 2, parts: [part("wall", "low-wall")], properties: [], code: "" },
  pillar: { name: "Pillar", group: "Building", version: 1, parts: [part("pillar", "pillar")], properties: [], code: "" },
  platform: { name: "Platform", group: "Building", version: 1, parts: [part("platform", "platform", undefined, { walkable: true, floor: "plate" })], properties: [], code: "" },
  ramp: { name: "Ramp", group: "Building", version: 1, parts: [part("ramp", "ramp", undefined, { walkable: true, floor: "plate" })], properties: [], code: "" },
  crate: { name: "Supply crate", group: "Things", version: 1, parts: [part("crate", "supply-crate", undefined, { walkable: true, floor: "plate" })], properties: [], code: "" },
  card: { name: "Key card", group: "Things", version: 1, pickUp: true, parts: [part("card", "card", undefined, loose)], properties: [], code: "" },
  door: { name: "Sliding door", group: "Devices", version: 1, actions: [{ name: "open" }], parts: [part("leaf", "door-leaf")], code: DOOR, properties: [
    own("opener", "reference", null), own("staysOpen", "number", 3, { unit: "s" })] },
  button: { name: "Button", group: "Devices", version: 1, actions: [{ name: "press", label: "Press" }], parts: [part("housing", "button-housing", [0, 1.1, 0], loose), part("knob", "knob", [0, 1.22, 0.07], loose)], code: BUTTON, properties: [own("needs", "reference", null)] },
  camera: { name: "Swivelling camera", group: "Devices", version: 2, news: "Turns more slowly, so that it is easier to pass.", watcher: true, eyePart: "head", parts: [part("bracket", "bracket", [0, 2.5, 0], loose), part("head", "camera-head", [0, 2.45, 0.2], loose)], code: camera(4), properties: [
    own("swivel", "number", 40, { unit: "°" }), ...watcher(9, 50, 2.55)] },
  siren: { name: "Siren", group: "Devices", version: 2, news: "Flashes faster.", parts: [part("housing", "siren-housing", [0, 2.3, 0], loose), part("lamp", "lamp", [0, 2.55, 0], loose)], code: SIREN, properties: [] },
  light: { name: "Light", group: "Devices", version: 1, parts: [part("lamp", "lamp", [0, 2.4, 0], loose)], code: "", properties: [built("brightness", "Brightness", 1, ""), { name: "colour", label: "Colour", type: "colour", default: "#ffd9a0", builtin: true }] },
  waypoint: { name: "Waypoint", group: "Invisible", version: 1, invisible: "flag", parts: [part("place", null, undefined, loose)], properties: [], code: "" },
  area: { name: "Area", group: "Invisible", version: 1, invisible: "area", parts: [part("area", null, undefined, { ...loose, boxes: [[0, 1, 0, 2, 2, 2]] })], code: AREA, properties: [own("solvesMission", "yes/no", false)] },
};

const copy = (x) => structuredClone(x);
/** The Mission's own copy of a ready-made definition. */
export const bring = (key) => ({ ...copy(READY[key]), origin: key, original: READY[key].code });

export function makeMission() {
  const definitions = Object.fromEntries(Object.keys(READY).map((k) => [k, bring(k)]));
  // Older copies, as if the game had moved on since: one changed by the author, one not.
  Object.assign(definitions.camera, { version: 1, original: camera(3), code: camera(2.5).replace("// it stops, stares and raises the alarm.", "// it stops, stares and raises the alarm.\n// Changed by me: it turns faster.") });
  const older = SIREN.replaceAll("0.3", "0.6");
  Object.assign(definitions.siren, { version: 1, original: older, code: older });
  definitions.warning = { name: "Warning light", group: "My own", version: 1, parts: [part("lamp", "lamp", [0, 2.4, 0], loose)], properties: [], code: WARNING };
  const instances = [];
  const add = (def, x, z, more = {}) => {
    const n = instances.filter((i) => i.def === def).length + 1;
    instances.push({ id: `${def}-${n}`, name: `${definitions[def].name} ${n}`, def, tags: [], x, y: 0, z, turn: 0, values: {}, ...more });
  };
  add("android", -6.5, 4.5, { name: "Android", tags: ["android"], turn: 90 });
  for (let x = -7; x < 8; x += 2) for (const z of [-6, 6]) add("wall", x, z);
  for (let z = -5; z < 6; z += 2) for (const x of [-8, 8]) add("wall", x, z, { turn: 90 });
  for (const z of [-5, -3, -1, 3, 5]) add("wall", 2, z, { turn: 90 });
  add("door", 2, 1, { name: "Hall door", turn: 90, values: { opener: "button-1" } });
  add("button", 1.84, 2.5, { name: "Door button", turn: 270, values: { needs: "card-1" } });
  add("card", -6.5, -4.5, { name: "Red key card" });
  add("camera", 1.8, -5.5, { name: "Yard camera", turn: 300, values: { swivel: 35 } });
  add("siren", 1.8, -0.6, { name: "Siren", turn: 270 });
  add("warning", 1.75, 4, { name: "Warning light", turn: 270 });
  add("crate", -2.5, -2);
  add("crate", -5, -2.5);
  add("crate", -1, 1.5, { turn: 15 });
  add("crate", -3.9, 1.6);
  add("platform", -6.5, 0.5);
  add("lowwall", -1, -4);
  add("waypoint", 5, -4.5, { name: "Patrol 1" });
  add("waypoint", 6.5, 0, { name: "Patrol 2" });
  add("waypoint", 4, 3.5, { name: "Patrol 3" });
  add("guard", 5, -4, { name: "Hall guard", turn: 0, values: { route: ["waypoint-1", "waypoint-2", "waypoint-3"] } });
  add("area", 6.5, 4.7, { name: "Exit", values: { solvesMission: true } });
  const tiles = {};
  for (let x = 2; x < 8; x++) for (let z = -6; z < -2; z++) tiles[`${x},${z}`] = { type: "carpet", turn: 0 };
  for (let x = -4; x < -1; x++) for (let z = 3; z < 5; z++) tiles[`${x},${z}`] = { type: "grating", turn: 0 };
  for (let z = 0; z < 2; z++) tiles[`1,${z}`] = { type: "hazard", turn: 90 };
  return {
    format: 1, id: "7f3a9c", title: "The locked hall", author: "", description: "A short visit to a guarded hall.", goal: "Find the red key card and reach the exit.",
    size: { x0: -8, z0: -6, x1: 8, z1: 6 }, sound: "station-hum",
    light: { ambient: 0.8, ambientColour: "#a9c4e0", main: 2, mainColour: "#cfe0ff", angle: 60 },
    floor: { basic: "plate", tiles }, definitions, instances,
  };
}
