import type {
  ActionDeclaration,
  ObjectDefinition,
  PartDefinition,
  PropertyDeclaration,
} from "../simulation/index.ts";

const DOOR_FRAME_PART: PartDefinition = {
  position: { x: 0, y: 0, z: 0 },
  rotation: 0,
  model: "door-frame",
  shapes: [
    {
      kind: "box",
      position: { x: -0.9, y: 1.5, z: 0 },
      rotation: 0,
      size: { x: 0.2, y: 3, z: 0.3 },
    },
    {
      kind: "box",
      position: { x: 0.9, y: 1.5, z: 0 },
      rotation: 0,
      size: { x: 0.2, y: 3, z: 0.3 },
    },
    {
      kind: "box",
      position: { x: 0, y: 2.65, z: 0 },
      rotation: 0,
      size: { x: 1.6, y: 0.7, z: 0.3 },
    },
  ],
  blocks: true,
  blocksView: true,
  walkable: false,
  routesLeadThrough: false,
  floorType: null,
  light: null,
};

function createDoorLeafPart(z: number): PartDefinition {
  return {
    position: { x: 0, y: 0, z },
    rotation: 0,
    model: "door-leaf",
    shapes: [
      {
        kind: "box",
        position: { x: 0, y: 1.15, z: 0 },
        rotation: 0,
        size: { x: 1.6, y: 2.3, z: 0.06 },
      },
    ],
    blocks: true,
    blocksView: true,
    walkable: false,
    routesLeadThrough: true,
    floorType: null,
    light: null,
  };
}

const DOOR_PROPERTIES: Readonly<Record<string, PropertyDeclaration>> = {
  opener: { type: "reference", default: null },
  staysOpen: { type: "number", default: 3 },
};

const DOOR_ACTIONS: Readonly<Record<string, ActionDeclaration>> = {
  open: {
    label: "Open",
    player: false,
    available: true,
    values: {},
  },
  close: {
    label: "Close",
    player: false,
    available: true,
    values: {},
  },
};

const DOOR_HANDLERS_CODE: readonly string[] = [
  'action("open", () => behave(open));',
  'action("close", () => behave(close));',
  "",
  "on(ACTION_PERFORMED, (event) => {",
  '  if (event.sender === self.opener && event.action === "press") {',
  '    self.call("open");',
  "  }",
  "});",
  "",
  'on("alarm", () => {',
  '  self.setAvailable("open", false);',
  "  behave(close);",
  "});",
  "",
  'on("alarm over", () => {',
  '  self.setAvailable("open", true);',
  "});",
];

export const SLIDING_DOOR_DEFINITION: ObjectDefinition = {
  name: "Sliding door",
  parts: {
    frame: DOOR_FRAME_PART,
    leaf: createDoorLeafPart(0),
  },
  builtIn: {},
  properties: DOOR_PROPERTIES,
  actions: DOOR_ACTIONS,
  code: [
    "const OPEN_X = 1.6;",
    "const MOVE_SECONDS = 1;",
    "",
    "async function open() {",
    "  if (self.parts.leaf.position.x !== OPEN_X) {",
    '    self.playSound("door-sound");',
    "    await self.parts.leaf.moveTo({ x: OPEN_X }, MOVE_SECONDS);",
    '    send("opened");',
    "  }",
    "  if (self.staysOpen > 0) await wait(self.staysOpen);",
    "  await close();",
    "}",
    "",
    "async function close() {",
    "  if (self.parts.leaf.position.x === 0) return;",
    '  self.playSound("door-sound");',
    "  await self.parts.leaf.moveTo({ x: 0 }, MOVE_SECONDS);",
    '  send("closed");',
    "}",
    "",
    ...DOOR_HANDLERS_CODE,
  ],
};

export const THREE_LEAF_DOOR_DEFINITION: ObjectDefinition = {
  name: "Three-leaf door",
  parts: {
    frame: DOOR_FRAME_PART,
    // Ordered front (+Z) to back (-Z) so every leaf visibly retracts and closes from the front face.
    leaf1: createDoorLeafPart(0.07),
    leaf2: createDoorLeafPart(0),
    leaf3: createDoorLeafPart(-0.07),
  },
  builtIn: {},
  properties: DOOR_PROPERTIES,
  actions: DOOR_ACTIONS,
  code: [
    "const OPEN_X = 1.6;",
    "const MOVE_SECONDS = 0.7;",
    "const OPEN_LEAVES = [self.parts.leaf1, self.parts.leaf2, self.parts.leaf3];",
    "const CLOSE_LEAVES = [self.parts.leaf3, self.parts.leaf2, self.parts.leaf1];",
    "",
    "async function open() {",
    "  let moved = false;",
    "  for (const leaf of OPEN_LEAVES) {",
    "    if (leaf.position.x !== OPEN_X) {",
    '      self.playSound("door-sound");',
    "      await leaf.moveTo({ x: OPEN_X }, MOVE_SECONDS);",
    "      moved = true;",
    "    }",
    "  }",
    '  if (moved) send("opened");',
    "  if (self.staysOpen > 0) await wait(self.staysOpen);",
    "  await close();",
    "}",
    "",
    "async function close() {",
    "  let moved = false;",
    "  for (const leaf of CLOSE_LEAVES) {",
    "    if (leaf.position.x !== 0) {",
    '      self.playSound("door-sound");',
    "      await leaf.moveTo({ x: 0 }, MOVE_SECONDS);",
    "      moved = true;",
    "    }",
    "  }",
    '  if (moved) send("closed");',
    "}",
    "",
    ...DOOR_HANDLERS_CODE,
  ],
};
