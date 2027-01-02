import type { ObjectDefinition } from "../simulation/index.ts";

export const BUTTON_DEFINITION: ObjectDefinition = {
  name: "Button",
  origin: { name: "button", version: 1 },
  parts: {
    body: {
      position: { x: 0, y: 0, z: 0 },
      rotation: 0,
      model: "button",
      shapes: [
        {
          kind: "box",
          position: { x: 0, y: 0.17, z: 0 },
          rotation: 0,
          size: { x: 0.26, y: 0.34, z: 0.14 },
        },
      ],
      blocks: false,
      blocksView: false,
      walkable: false,
      routesLeadThrough: false,
      floorType: null,
      light: null,
    },
  },
  builtIn: {},
  properties: {},
  actions: {
    press: {
      label: "Press",
      player: true,
      available: true,
      values: {},
    },
  },
  code: [
    'action("press", () => {',
    '  self.playSound("click");',
    "  behave(async () => {",
    "    self.parts.body.light = {",
    '      color: "#4de8ff",',
    "      strength: 1.5,",
    "      range: 2.5,",
    "      flashing: false,",
    "    };",
    "    await wait(0.3);",
    "    self.parts.body.light = null;",
    "  });",
    "});",
  ],
};

export const LIGHT_DEFINITION: ObjectDefinition = {
  name: "Light",
  origin: { name: "light", version: 1 },
  parts: {
    lamp: {
      position: { x: 0, y: 0, z: 0 },
      rotation: 0,
      model: "lamp",
      shapes: [
        {
          kind: "box",
          position: { x: 0, y: 0.12, z: 0 },
          rotation: 0,
          size: { x: 0.56, y: 0.24, z: 0.22 },
        },
      ],
      blocks: false,
      blocksView: false,
      walkable: false,
      routesLeadThrough: false,
      floorType: null,
      light: null,
    },
  },
  builtIn: {},
  properties: {
    color: { type: "color", default: "#ffdca8" },
    strength: { type: "number", default: 1.5 },
    range: { type: "number", default: 6 },
    startsOn: { type: "yes/no", default: true },
  },
  actions: {
    "switch on": {
      label: "Switch on",
      player: false,
      available: true,
      values: {},
    },
    "switch off": {
      label: "Switch off",
      player: false,
      available: true,
      values: {},
    },
  },
  code: [
    "function switchOn() {",
    "  self.parts.lamp.light = {",
    "    color: self.color,",
    "    strength: self.strength,",
    "    range: self.range,",
    "    flashing: false,",
    "  };",
    "}",
    "",
    "function switchOff() {",
    "  self.parts.lamp.light = null;",
    "}",
    "",
    "if (self.startsOn) switchOn();",
    "",
    'action("switch on", () => switchOn());',
    'action("switch off", () => switchOff());',
  ],
};
