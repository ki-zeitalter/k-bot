import { readdirSync, readFileSync } from "node:fs";
import { Box3, Vector3 } from "three";
import { afterEach, describe, expect, test } from "vitest";
import { readFinishedModel } from "../scripts/assets/model-files.ts";
import { measure } from "../scripts/assets/model-geometry.ts";
import type { AssetKind } from "../src/asset-catalog/types.ts";
import {
  collectUsedAssets,
  readMission,
  writeMission,
} from "../src/mission-files/index.ts";
import {
  createMissionRunner,
  type MissionRunner,
} from "../src/mission-runner/index.ts";
import {
  copyReadyMadeDefinition,
  copyReadyMadeDefinitions,
  getReadyMadeDefinition,
  READY_MADE_DEFINITIONS,
  type ReadyMadeDefinitionId,
} from "../src/object-definitions/index.ts";
import type {
  Mission,
  ObjectDefinition,
  ObjectState,
  PartDefinition,
  ShapeDefinition,
  SimulationEvent,
  SimulationInput,
} from "../src/simulation/index.ts";

const quickjsWasm = readFileSync(
  new URL(import.meta.resolve("quickjs-wasi/quickjs.wasm")),
);

/** Builds the real Asset catalog from `assets/` on disk without Vite's `import.meta.glob`. */
function readDiskAssetCatalog(): ReadonlyMap<
  string,
  { readonly kind: AssetKind }
> {
  const catalog = new Map<string, { readonly kind: AssetKind }>();
  for (const entry of readdirSync("assets", { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const files = readdirSync(`assets/${entry.name}`);
    if (files.some((file) => file.endsWith(".glb"))) {
      catalog.set(entry.name, { kind: "model" });
    } else if (files.some((file) => file.endsWith(".mp3"))) {
      catalog.set(entry.name, { kind: "sound" });
    } else if (
      files.some((file) => file.endsWith(".webp") && file !== "reference.webp")
    ) {
      catalog.set(entry.name, { kind: "image" });
    }
  }
  return catalog;
}

const diskAssets = readDiskAssetCatalog();

function buildMissionWithDefinitions(
  definitions: Readonly<Record<string, ObjectDefinition>>,
  extraObjects: readonly Record<string, unknown>[],
): { readonly mission: Mission; readonly warnings: readonly unknown[] } {
  const raw = {
    formatVersion: 1,
    id: "22222222-2222-4222-8222-222222222222",
    title: "Ready-made test",
    description: "Small Mission exercising ready-made Object Definitions.",
    goal: "Verify ready-made behaviour.",
    author: "tester",
    bounds: { minX: -10, minZ: -10, maxX: 10, maxZ: 10 },
    light: {
      surroundings: { color: "#5f7f9f", strength: 0.5 },
      main: {
        direction: { x: 12, y: -20, z: -6 },
        color: "#8fb4e0",
        strength: 0.9,
      },
    },
    floor: { type: "metal-plate", tiles: [] },
    definitions,
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 4 },
        rotation: 180,
      },
      ...extraObjects,
    ],
  };

  const result = readMission(raw, { knownAssets: diskAssets });
  if (!result.ok) {
    throw new Error(`Invalid Mission: ${result.errors.join("; ")}`);
  }
  return { mission: result.mission, warnings: result.warnings };
}

function shapeToBox(shape: ShapeDefinition): Box3 {
  const halfX = shape.size.x / 2;
  const halfY = shape.size.y / 2;
  const halfZ = shape.size.z / 2;
  return new Box3(
    new Vector3(
      shape.position.x - halfX,
      shape.position.y - halfY,
      shape.position.z - halfZ,
    ),
    new Vector3(
      shape.position.x + halfX,
      shape.position.y + halfY,
      shape.position.z + halfZ,
    ),
  );
}

function shapeUnionBox(part: PartDefinition): Box3 {
  const union = new Box3();
  for (const shape of part.shapes) {
    union.union(shapeToBox(shape));
  }
  return union;
}

const activeRunners: MissionRunner[] = [];

afterEach(() => {
  while (activeRunners.length > 0) {
    activeRunners.pop()!.stop();
  }
});

async function startRunner(mission: Mission): Promise<MissionRunner> {
  const runner = createMissionRunner({ wasm: quickjsWasm });
  activeRunners.push(runner);
  await runner.start(mission, { seed: 1 });
  return runner;
}

const IDLE: SimulationInput = { x: 0, z: 0, jump: false, run: false };

function stepMany(
  runner: MissionRunner,
  steps: number,
  input: SimulationInput = IDLE,
): SimulationEvent[] {
  const events: SimulationEvent[] = [];
  for (let i = 0; i < steps; i++) {
    events.push(...runner.step(input).events);
  }
  return events;
}

function callObjectAction(
  runner: MissionRunner,
  target: string,
  action: string,
  caller = "android-1",
) {
  return runner.step({
    ...IDLE,
    actionCalls: [{ caller, target, action }],
  });
}

function getObject(runner: MissionRunner, id: string): ObjectState {
  const found = runner.state.objects.find((obj) => obj.id === id);
  if (!found) throw new Error(`Object "${id}" not found`);
  return found;
}

function expectNoMistakes(runner: MissionRunner): void {
  expect(
    runner.log.filter((e) => e.kind === "error" || e.kind === "warning"),
  ).toEqual([]);
}

async function expectPartShapesFitModel(part: PartDefinition): Promise<void> {
  expect(part.model).not.toBeNull();
  const doc = await readFinishedModel(`assets/${part.model}/${part.model}.glb`);
  const modelBox = measure(doc);
  const shapeBox = shapeUnionBox(part);
  expect(shapeBox.min.x).toBeCloseTo(modelBox.min.x, 2);
  expect(shapeBox.min.y).toBeCloseTo(modelBox.min.y, 2);
  expect(shapeBox.min.z).toBeCloseTo(modelBox.min.z, 2);
  expect(shapeBox.max.x).toBeCloseTo(modelBox.max.x, 2);
  expect(shapeBox.max.y).toBeCloseTo(modelBox.max.y, 2);
  expect(shapeBox.max.z).toBeCloseTo(modelBox.max.z, 2);
}

/** Small test helper definition that sends "alarm"/"alarm over" and logs door announcements. */
function makeControllerDefinition(): ObjectDefinition {
  return {
    name: "Test controller",
    parts: {},
    builtIn: {},
    properties: {},
    actions: {
      raise: { label: "Raise", player: false, available: true, values: {} },
      clear: { label: "Clear", player: false, available: true, values: {} },
    },
    code: [
      'action("raise", () => send("alarm"));',
      'action("clear", () => send("alarm over"));',
      'on("opened", ({ sender }) => log("heard:opened:" + sender.id));',
      'on("closed", ({ sender }) => log("heard:closed:" + sender.id));',
      "on(ACTION_REFUSED, ({ sender, action }) => {",
      '  log("heard:refused:" + sender.id + ":" + action);',
      "});",
    ],
  };
}

function codeLogs(runner: MissionRunner): string[] {
  return runner.log
    .filter((entry) => entry.kind === "code")
    .map((entry) => entry.text);
}

function expectFrameShapesClearOpening(framePart: PartDefinition): void {
  const clearOpening = new Box3(
    new Vector3(-0.79, 0.01, -0.14),
    new Vector3(0.79, 2.29, 0.14),
  );
  for (const shape of framePart.shapes) {
    expect(shapeToBox(shape).intersectsBox(clearOpening)).toBe(false);
  }
}

describe("ready-made wall Object Definitions and catalog", () => {
  const WALL_IDS: readonly ReadyMadeDefinitionId[] = [
    "wall-1m",
    "wall-2m",
    "wall-4m",
  ];

  test("walls of 1, 2 and 4 m are kept at version 1, have no code, and copy with origin intact", () => {
    for (const id of WALL_IDS) {
      const entry = getReadyMadeDefinition(id);
      expect(entry).toBeDefined();
      expect(entry?.id).toBe(id);
      expect(entry?.version).toBe(1);
      expect(entry?.definition.origin).toEqual({ name: id, version: 1 });
      expect(entry?.definition.code).toEqual([]);
      expect(READY_MADE_DEFINITIONS.some((item) => item.id === id)).toBe(true);

      const copyA = copyReadyMadeDefinition(id);
      const copyB = copyReadyMadeDefinition(id);
      expect(copyA).toEqual(entry?.definition);
      expect(copyA).not.toBe(copyB);
      expect(copyA.parts).not.toBe(copyB.parts);
    }

    expect(getReadyMadeDefinition("no-such-definition")).toBeUndefined();
  });

  test("walls load cleanly with zero warnings, round-trip through Mission files, and fit their handmade models", async () => {
    const { mission, warnings } = buildMissionWithDefinitions(
      copyReadyMadeDefinitions(WALL_IDS),
      [
        {
          id: "w1",
          definition: "wall-1m",
          position: { x: -3, y: 0, z: 0 },
          rotation: 0,
        },
        {
          id: "w2",
          definition: "wall-2m",
          position: { x: 0, y: 0, z: 0 },
          rotation: 0,
        },
        {
          id: "w4",
          definition: "wall-4m",
          position: { x: 4, y: 0, z: 0 },
          rotation: 0,
        },
      ],
    );

    expect(warnings).toEqual([]);

    const reread = readMission(writeMission(mission), {
      knownAssets: diskAssets,
    });
    expect(reread.ok).toBe(true);
    if (!reread.ok) return;
    expect(reread.warnings).toEqual([]);
    for (const id of WALL_IDS) {
      expect(reread.mission.definitions[id]?.origin).toEqual({
        name: id,
        version: 1,
      });
    }

    const used = collectUsedAssets(mission, diskAssets);
    for (const id of WALL_IDS) {
      expect(used.models.has(id)).toBe(true);
    }

    const runner = await startRunner(mission);
    expect(runner.log.filter((entry) => entry.kind !== "info")).toEqual([]);

    for (const id of WALL_IDS) {
      const part = mission.definitions[id]!.parts["wall"]!;
      expect(part.blocks).toBe(true);
      expect(part.blocksView).toBe(true);
      expect(part.walkable).toBe(false);
      expect(part.routesLeadThrough).toBe(false);
      await expectPartShapesFitModel(part);
    }
  });
});

describe("ready-made button Object Definition", () => {
  test("button declares player Object Action press, has sensible flags, and fits its model", async () => {
    const entry = getReadyMadeDefinition("button");
    expect(entry?.version).toBe(1);
    expect(entry?.definition.origin).toEqual({ name: "button", version: 1 });
    expect(entry?.definition.properties).toEqual({});
    expect(entry?.definition.actions["press"]).toEqual({
      label: "Press",
      player: true,
      available: true,
      values: {},
    });

    const { mission, warnings } = buildMissionWithDefinitions(
      copyReadyMadeDefinitions(["button"]),
      [
        {
          id: "btn-1",
          definition: "button",
          position: { x: 2, y: 1.2, z: -1 },
          rotation: 0,
        },
      ],
    );
    expect(warnings).toEqual([]);

    const used = collectUsedAssets(mission, diskAssets);
    expect(used.models.has("button")).toBe(true);
    expect(used.sounds.has("click")).toBe(true);

    const bodyPart = mission.definitions["button"]!.parts["body"]!;
    expect(bodyPart.blocks).toBe(false);
    expect(bodyPart.blocksView).toBe(false);
    expect(bodyPart.walkable).toBe(false);
    expect(bodyPart.routesLeadThrough).toBe(false);
    await expectPartShapesFitModel(bodyPart);
  });

  test("button clicks, lights up briefly when pressed, and extends its light on repeat press", async () => {
    const { mission } = buildMissionWithDefinitions(
      copyReadyMadeDefinitions(["button"]),
      [
        {
          id: "btn-1",
          definition: "button",
          position: { x: 2, y: 1.2, z: -1 },
          rotation: 0,
        },
      ],
    );
    const runner = await startRunner(mission);
    expect(getObject(runner, "btn-1").parts["body"]?.light).toBeNull();

    // External Object Action call executes during the Simulation Step that receives it.
    const pressResult = callObjectAction(runner, "btn-1", "press");
    expect(pressResult.events).toContainEqual({
      type: "sound",
      object: "btn-1",
      asset: "click",
      position: { x: 2, y: 1.2, z: -1 },
    });
    const lit = getObject(runner, "btn-1").parts["body"]?.light;
    expect(lit).not.toBeNull();
    expect(lit?.flashing).toBe(false);
    expect(lit?.strength).toBeGreaterThan(0);
    expect(lit?.range).toBeGreaterThan(0);

    // Re-pressing midway extends the brief glow instead of cutting it short.
    stepMany(runner, 10);
    expect(getObject(runner, "btn-1").parts["body"]?.light).not.toBeNull();
    const secondPress = callObjectAction(runner, "btn-1", "press");
    expect(secondPress.events).toContainEqual({
      type: "sound",
      object: "btn-1",
      asset: "click",
      position: { x: 2, y: 1.2, z: -1 },
    });

    stepMany(runner, 10);
    expect(getObject(runner, "btn-1").parts["body"]?.light).not.toBeNull();

    stepMany(runner, 15);
    expect(getObject(runner, "btn-1").parts["body"]?.light).toBeNull();
    expectNoMistakes(runner);
  });
});

describe("ready-made light Object Definition", () => {
  test("light declares its Properties and Object Actions, sets sensible flags, and fits its model", async () => {
    const entry = getReadyMadeDefinition("light");
    expect(entry?.version).toBe(1);
    expect(entry?.definition.origin).toEqual({ name: "light", version: 1 });
    expect(Object.keys(entry?.definition.properties ?? {}).toSorted()).toEqual([
      "color",
      "range",
      "startsOn",
      "strength",
    ]);
    expect(entry?.definition.actions["switch on"]?.player).toBe(false);
    expect(entry?.definition.actions["switch off"]?.player).toBe(false);

    const { mission, warnings } = buildMissionWithDefinitions(
      copyReadyMadeDefinitions(["light"]),
      [
        {
          id: "lamp-1",
          definition: "light",
          position: { x: 0, y: 2.5, z: 0 },
          rotation: 0,
        },
      ],
    );
    expect(warnings).toEqual([]);

    const lampPart = mission.definitions["light"]!.parts["lamp"]!;
    expect(lampPart.blocks).toBe(false);
    expect(lampPart.blocksView).toBe(false);
    expect(lampPart.walkable).toBe(false);
    expect(lampPart.routesLeadThrough).toBe(false);
    await expectPartShapesFitModel(lampPart);
  });

  test("light honours startsOn and its Properties and switches on and off via Object Actions", async () => {
    const { mission } = buildMissionWithDefinitions(
      copyReadyMadeDefinitions(["light"]),
      [
        {
          id: "lamp-on",
          definition: "light",
          position: { x: -2, y: 2.5, z: 0 },
          rotation: 0,
          properties: {
            color: "#88ccff",
            strength: 2.2,
            range: 9,
            startsOn: true,
          },
        },
        {
          id: "lamp-off",
          definition: "light",
          position: { x: 2, y: 2.5, z: 0 },
          rotation: 0,
          properties: {
            color: "#ffaa44",
            strength: 1.8,
            range: 7,
            startsOn: false,
          },
        },
      ],
    );

    const runner = await startRunner(mission);
    expect(getObject(runner, "lamp-on").parts["lamp"]?.light).toEqual({
      color: "#88ccff",
      strength: 2.2,
      range: 9,
      flashing: false,
    });
    expect(getObject(runner, "lamp-off").parts["lamp"]?.light).toBeNull();

    runner.step({
      ...IDLE,
      actionCalls: [
        { caller: "android-1", target: "lamp-on", action: "switch off" },
        { caller: "android-1", target: "lamp-off", action: "switch on" },
      ],
    });
    expect(getObject(runner, "lamp-on").parts["lamp"]?.light).toBeNull();
    expect(getObject(runner, "lamp-off").parts["lamp"]?.light).toEqual({
      color: "#ffaa44",
      strength: 1.8,
      range: 7,
      flashing: false,
    });

    runner.step({
      ...IDLE,
      actionCalls: [
        { caller: "android-1", target: "lamp-on", action: "switch on" },
        { caller: "android-1", target: "lamp-off", action: "switch off" },
      ],
    });
    expect(getObject(runner, "lamp-on").parts["lamp"]?.light).toEqual({
      color: "#88ccff",
      strength: 2.2,
      range: 9,
      flashing: false,
    });
    expect(getObject(runner, "lamp-off").parts["lamp"]?.light).toBeNull();
    expectNoMistakes(runner);
  });
});

describe("ready-made siren Object Definition", () => {
  test("siren flashes and sounds from alarm to alarm over, and fits its model", async () => {
    const entry = getReadyMadeDefinition("siren");
    expect(entry?.version).toBe(1);
    expect(entry?.definition.origin).toEqual({ name: "siren", version: 1 });
    expect(entry?.definition.properties).toEqual({});
    expect(entry?.definition.actions).toEqual({});

    const { mission, warnings } = buildMissionWithDefinitions(
      {
        ...copyReadyMadeDefinitions(["siren"]),
        controller: makeControllerDefinition(),
      },
      [
        {
          id: "siren-1",
          definition: "siren",
          position: { x: 0, y: 2.6, z: -2 },
          rotation: 0,
        },
        {
          id: "ctrl-1",
          definition: "controller",
          position: { x: 0, y: 0, z: 0 },
          rotation: 0,
        },
      ],
    );
    expect(warnings).toEqual([]);

    const used = collectUsedAssets(mission, diskAssets);
    expect(used.models.has("siren-model")).toBe(true);
    expect(used.sounds.has("siren")).toBe(true);

    const lampPart = mission.definitions["siren"]!.parts["lamp"]!;
    expect(lampPart.blocks).toBe(false);
    expect(lampPart.blocksView).toBe(false);
    expect(lampPart.walkable).toBe(false);
    expect(lampPart.routesLeadThrough).toBe(false);
    await expectPartShapesFitModel(lampPart);

    const runner = await startRunner(mission);
    expect(getObject(runner, "siren-1").parts["lamp"]?.light).toBeNull();
    expect(getObject(runner, "siren-1").sound).toBeNull();

    // Simulation Step 1 runs Object Action "raise" -> queues "alarm"; Simulation Step 2 delivers it.
    callObjectAction(runner, "ctrl-1", "raise");
    runner.step(IDLE);

    const active = getObject(runner, "siren-1");
    expect(active.sound).toBe("siren");
    expect(active.parts["lamp"]?.light?.flashing).toBe(true);
    expect(active.parts["lamp"]?.light?.strength).toBeGreaterThan(0);
    expect(active.parts["lamp"]?.light?.range).toBeGreaterThan(0);

    callObjectAction(runner, "ctrl-1", "clear");
    runner.step(IDLE);

    const quiet = getObject(runner, "siren-1");
    expect(quiet.sound).toBeNull();
    expect(quiet.parts["lamp"]?.light).toBeNull();
    expectNoMistakes(runner);
  });
});

function makeSlidingDoorMission() {
  return buildMissionWithDefinitions(
    {
      ...copyReadyMadeDefinitions(["button", "sliding-door"]),
      controller: makeControllerDefinition(),
    },
    [
      {
        id: "btn-1",
        definition: "button",
        position: { x: -1.5, y: 1.2, z: 0.2 },
        rotation: 0,
      },
      {
        id: "btn-other",
        definition: "button",
        position: { x: 1.5, y: 1.2, z: 0.2 },
        rotation: 0,
      },
      {
        id: "door-1",
        definition: "sliding-door",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
        properties: { opener: "btn-1", staysOpen: 0.5 },
      },
      {
        id: "ctrl-1",
        definition: "controller",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
      },
    ],
  );
}

describe("ready-made sliding-door Object Definition", () => {
  test("sliding door shapes fit door-frame and door-leaf, leave the opening clear, and set sensible flags", async () => {
    const entry = getReadyMadeDefinition("sliding-door");
    expect(entry?.version).toBe(1);
    expect(entry?.definition.origin).toEqual({
      name: "sliding-door",
      version: 1,
    });
    expect(Object.keys(entry?.definition.properties ?? {}).toSorted()).toEqual([
      "opener",
      "staysOpen",
    ]);
    expect(entry?.definition.actions["open"]?.player).toBe(false);
    expect(entry?.definition.actions["close"]?.player).toBe(false);

    const { mission, warnings } = makeSlidingDoorMission();
    expect(warnings).toEqual([]);

    const used = collectUsedAssets(mission, diskAssets);
    expect(used.models.has("door-frame")).toBe(true);
    expect(used.models.has("door-leaf")).toBe(true);
    expect(used.sounds.has("door-sound")).toBe(true);

    const doorDef = mission.definitions["sliding-door"]!;
    const framePart = doorDef.parts["frame"]!;
    const leafPart = doorDef.parts["leaf"]!;
    expect(framePart.blocks).toBe(true);
    expect(framePart.blocksView).toBe(true);
    expect(framePart.walkable).toBe(false);
    expect(framePart.routesLeadThrough).toBe(false);
    await expectPartShapesFitModel(framePart);
    expectFrameShapesClearOpening(framePart);

    expect(leafPart.blocks).toBe(true);
    expect(leafPart.blocksView).toBe(true);
    expect(leafPart.walkable).toBe(false);
    expect(leafPart.routesLeadThrough).toBe(true);
    await expectPartShapesFitModel(leafPart);
  });

  test("sliding door opens when its opener is pressed, ignores other buttons, auto-closes, and announces opened and closed", async () => {
    const { mission } = makeSlidingDoorMission();
    const runner = await startRunner(mission);

    // Pressing an unrelated button does not open the door.
    callObjectAction(runner, "btn-other", "press");
    stepMany(runner, 10);
    expect(getObject(runner, "door-1").parts["leaf"]?.position.x).toBe(0);

    // Pressing its opener slides the leaf open, plays door-sound, and announces "opened".
    callObjectAction(runner, "btn-1", "press");
    const openEvents = stepMany(runner, 70);
    expect(
      openEvents.some(
        (e) =>
          e.type === "sound" &&
          e.object === "door-1" &&
          e.asset === "door-sound",
      ),
    ).toBe(true);
    expect(getObject(runner, "door-1").parts["leaf"]?.position.x).toBeCloseTo(
      1.6,
      5,
    );
    expect(codeLogs(runner)).toEqual(["heard:opened:door-1"]);

    // After staysOpen (0.5 s = 30 Simulation Steps), it closes by itself and announces "closed".
    const closeEvents = stepMany(runner, 100);
    expect(
      closeEvents.some(
        (e) =>
          e.type === "sound" &&
          e.object === "door-1" &&
          e.asset === "door-sound",
      ),
    ).toBe(true);
    expect(getObject(runner, "door-1").parts["leaf"]?.position.x).toBeCloseTo(
      0,
      5,
    );
    expect(codeLogs(runner)).toEqual([
      "heard:opened:door-1",
      "heard:closed:door-1",
    ]);
    expectNoMistakes(runner);
  });

  test("alarm closes and locks a sliding door even while opening, and alarm over unlocks it", async () => {
    const { mission } = makeSlidingDoorMission();
    const runner = await startRunner(mission);

    callObjectAction(runner, "btn-1", "press");
    stepMany(runner, 30);
    const midX = getObject(runner, "door-1").parts["leaf"]!.position.x;
    expect(midX).toBeGreaterThan(0.2);
    expect(midX).toBeLessThan(1.4);

    // Alarm interrupts opening without announcing "opened", closes the door, announces "closed", and locks "open".
    callObjectAction(runner, "ctrl-1", "raise");
    stepMany(runner, 70);
    expect(getObject(runner, "door-1").parts["leaf"]?.position.x).toBeCloseTo(
      0,
      5,
    );
    expect(getObject(runner, "door-1").available["open"]).toBe(false);
    expect(codeLogs(runner)).toEqual(["heard:closed:door-1"]);

    // Raising alarm again when already closed emits no spurious "closed" or sound.
    callObjectAction(runner, "ctrl-1", "raise");
    const redundantAlarmEvents = stepMany(runner, 10);
    expect(
      redundantAlarmEvents.some(
        (e) => e.type === "sound" && e.object === "door-1",
      ),
    ).toBe(false);
    expect(codeLogs(runner)).toEqual(["heard:closed:door-1"]);

    // Pressing the opener while locked is refused and leaves the door shut.
    callObjectAction(runner, "btn-1", "press");
    stepMany(runner, 20);
    expect(getObject(runner, "door-1").parts["leaf"]?.position.x).toBe(0);
    expect(codeLogs(runner)).toContain("heard:refused:door-1:open");

    // "alarm over" unlocks the door, allowing opener press and explicit close Object Action to work again.
    callObjectAction(runner, "ctrl-1", "clear");
    stepMany(runner, 2);
    expect(getObject(runner, "door-1").available["open"]).toBe(true);

    callObjectAction(runner, "btn-1", "press");
    stepMany(runner, 70);
    expect(getObject(runner, "door-1").parts["leaf"]?.position.x).toBeCloseTo(
      1.6,
      5,
    );

    callObjectAction(runner, "door-1", "close");
    stepMany(runner, 70);
    expect(getObject(runner, "door-1").parts["leaf"]?.position.x).toBeCloseTo(
      0,
      5,
    );
    expectNoMistakes(runner);
  });
});

function makeThreeLeafDoorMission() {
  return buildMissionWithDefinitions(
    {
      ...copyReadyMadeDefinitions(["button", "three-leaf-door"]),
      controller: makeControllerDefinition(),
    },
    [
      {
        id: "btn-1",
        definition: "button",
        position: { x: -1.5, y: 1.2, z: 0.2 },
        rotation: 0,
      },
      {
        id: "door-3",
        definition: "three-leaf-door",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
        properties: { opener: "btn-1", staysOpen: 0.5 },
      },
      {
        id: "ctrl-1",
        definition: "controller",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
      },
    ],
  );
}

function leafPositionsX(runner: MissionRunner) {
  const parts = getObject(runner, "door-3").parts;
  return [
    parts["leaf1"]!.position.x,
    parts["leaf2"]!.position.x,
    parts["leaf3"]!.position.x,
  ] as const;
}

describe("ready-made three-leaf-door Object Definition", () => {
  test("three-leaf door shapes fit its models, stack front-to-back inside the frame channel, and set sensible flags", async () => {
    const entry = getReadyMadeDefinition("three-leaf-door");
    expect(entry?.version).toBe(1);
    expect(entry?.definition.origin).toEqual({
      name: "three-leaf-door",
      version: 1,
    });
    expect(Object.keys(entry?.definition.properties ?? {}).toSorted()).toEqual([
      "opener",
      "staysOpen",
    ]);
    expect(entry?.definition.actions["open"]?.player).toBe(false);
    expect(entry?.definition.actions["close"]?.player).toBe(false);

    const { mission, warnings } = makeThreeLeafDoorMission();
    expect(warnings).toEqual([]);

    const doorDef = mission.definitions["three-leaf-door"]!;
    const framePart = doorDef.parts["frame"]!;
    expect(framePart.blocks).toBe(true);
    expect(framePart.blocksView).toBe(true);
    expect(framePart.walkable).toBe(false);
    expect(framePart.routesLeadThrough).toBe(false);
    await expectPartShapesFitModel(framePart);
    expectFrameShapesClearOpening(framePart);

    // Three parallel leaves sit front (+Z) to back (-Z) inside the door frame channel (z in [-0.11, +0.11]).
    const leafParts = [
      doorDef.parts["leaf1"]!,
      doorDef.parts["leaf2"]!,
      doorDef.parts["leaf3"]!,
    ];
    for (const leaf of leafParts) {
      expect(leaf.blocks).toBe(true);
      expect(leaf.blocksView).toBe(true);
      expect(leaf.walkable).toBe(false);
      expect(leaf.routesLeadThrough).toBe(true);
      await expectPartShapesFitModel(leaf);
      const halfDepth = leaf.shapes[0]!.size.z / 2;
      expect(leaf.position.z - halfDepth).toBeGreaterThan(-0.11);
      expect(leaf.position.z + halfDepth).toBeLessThan(0.11);
    }
    expect(leafParts[0]!.position.z - leafParts[1]!.position.z).toBeGreaterThan(
      0.06,
    );
    expect(leafParts[1]!.position.z - leafParts[2]!.position.z).toBeGreaterThan(
      0.06,
    );
  });

  test("three-leaf door moves its three leaves one after the other while opening and closing", async () => {
    const { mission } = makeThreeLeafDoorMission();
    const runner = await startRunner(mission);

    callObjectAction(runner, "btn-1", "press");

    // Midway through leaf 1: only leaf 1 has moved.
    stepMany(runner, 25);
    let [x1, x2, x3] = leafPositionsX(runner);
    expect(x1).toBeGreaterThan(0.2);
    expect(x1).toBeLessThan(1.5);
    expect(x2).toBe(0);
    expect(x3).toBe(0);
    expect(codeLogs(runner)).toEqual([]);

    // Midway through leaf 2: leaf 1 is open, leaf 2 is moving, leaf 3 is still closed.
    stepMany(runner, 42);
    [x1, x2, x3] = leafPositionsX(runner);
    expect(x1).toBeCloseTo(1.6, 5);
    expect(x2).toBeGreaterThan(0.2);
    expect(x2).toBeLessThan(1.5);
    expect(x3).toBe(0);
    expect(codeLogs(runner)).toEqual([]);

    // Midway through leaf 3: leaves 1 and 2 are open, leaf 3 is moving.
    stepMany(runner, 42);
    [x1, x2, x3] = leafPositionsX(runner);
    expect(x1).toBeCloseTo(1.6, 5);
    expect(x2).toBeCloseTo(1.6, 5);
    expect(x3).toBeGreaterThan(0.2);
    expect(x3).toBeLessThan(1.5);
    expect(codeLogs(runner)).toEqual([]);

    // Once leaf 3 finishes, all three are open and "opened" is announced.
    stepMany(runner, 30);
    expect(leafPositionsX(runner)).toEqual([1.6, 1.6, 1.6]);
    expect(codeLogs(runner)).toEqual(["heard:opened:door-3"]);

    // After staysOpen, they close one after the other (leaf 3, then 2, then 1).
    stepMany(runner, 45);
    [x1, x2, x3] = leafPositionsX(runner);
    expect(x1).toBeCloseTo(1.6, 5);
    expect(x2).toBeCloseTo(1.6, 5);
    expect(x3).toBeGreaterThan(0);
    expect(x3).toBeLessThan(1.6);

    stepMany(runner, 42);
    [x1, x2, x3] = leafPositionsX(runner);
    expect(x1).toBeCloseTo(1.6, 5);
    expect(x2).toBeGreaterThan(0);
    expect(x2).toBeLessThan(1.6);
    expect(x3).toBeCloseTo(0, 5);

    stepMany(runner, 42);
    [x1, x2, x3] = leafPositionsX(runner);
    expect(x1).toBeGreaterThan(0);
    expect(x1).toBeLessThan(1.6);
    expect(x2).toBeCloseTo(0, 5);
    expect(x3).toBeCloseTo(0, 5);

    stepMany(runner, 40);
    expect(leafPositionsX(runner)).toEqual([0, 0, 0]);
    expect(codeLogs(runner)).toEqual([
      "heard:opened:door-3",
      "heard:closed:door-3",
    ]);
    expectNoMistakes(runner);
  });

  test("alarm interrupts a three-leaf door mid-open, closes its opened leaves, locks open, and alarm over unlocks it", async () => {
    const { mission } = makeThreeLeafDoorMission();
    const runner = await startRunner(mission);

    // Press opener and wait until leaf 1 is open and leaf 2 is midway.
    callObjectAction(runner, "btn-1", "press");
    stepMany(runner, 67);
    const [x1, x2, x3] = leafPositionsX(runner);
    expect(x1).toBeCloseTo(1.6, 5);
    expect(x2).toBeGreaterThan(0.2);
    expect(x2).toBeLessThan(1.5);
    expect(x3).toBe(0);

    // Alarm interrupts opening without announcing "opened", closes leaf 2 then leaf 1, announces "closed", and locks "open".
    callObjectAction(runner, "ctrl-1", "raise");
    stepMany(runner, 110);
    expect(leafPositionsX(runner)).toEqual([0, 0, 0]);
    expect(getObject(runner, "door-3").available["open"]).toBe(false);
    expect(codeLogs(runner)).toEqual(["heard:closed:door-3"]);

    callObjectAction(runner, "ctrl-1", "clear");
    stepMany(runner, 2);
    expect(getObject(runner, "door-3").available["open"]).toBe(true);
    expectNoMistakes(runner);
  });
});

describe("all ready-made Object Definitions together", () => {
  test("every ready-made definition loads with zero warnings or errors and remembers version 1 origin", async () => {
    const expectedIds = [
      "button",
      "sliding-door",
      "three-leaf-door",
      "siren",
      "light",
      "wall-1m",
      "wall-2m",
      "wall-4m",
    ];
    expect(READY_MADE_DEFINITIONS.map((entry) => entry.id)).toEqual(
      expectedIds,
    );
    for (const entry of READY_MADE_DEFINITIONS) {
      expect(entry.version).toBe(1);
      expect(entry.definition.origin).toEqual({ name: entry.id, version: 1 });
    }

    const definitions = copyReadyMadeDefinitions();
    expect(Object.keys(definitions)).toEqual(expectedIds);

    const { mission, warnings } = buildMissionWithDefinitions(definitions, [
      {
        id: "w1",
        definition: "wall-1m",
        position: { x: -5.5, y: 0, z: -2 },
        rotation: 0,
      },
      {
        id: "w2",
        definition: "wall-2m",
        position: { x: -4, y: 0, z: -2 },
        rotation: 0,
      },
      {
        id: "door-1",
        definition: "sliding-door",
        position: { x: -2, y: 0, z: -2 },
        rotation: 0,
        properties: { opener: "btn-1" },
      },
      {
        id: "w4",
        definition: "wall-4m",
        position: { x: 1, y: 0, z: -2 },
        rotation: 0,
      },
      {
        id: "door-3",
        definition: "three-leaf-door",
        position: { x: 4, y: 0, z: -2 },
        rotation: 0,
        properties: { opener: "btn-1" },
      },
      {
        id: "btn-1",
        definition: "button",
        position: { x: -3.4, y: 1.2, z: -1.85 },
        rotation: 0,
      },
      {
        id: "siren-1",
        definition: "siren",
        position: { x: -0.4, y: 2.5, z: -1.85 },
        rotation: 0,
      },
      {
        id: "lamp-1",
        definition: "light",
        position: { x: 1, y: 2.5, z: -1.85 },
        rotation: 0,
      },
    ]);

    expect(warnings).toEqual([]);

    const reread = readMission(writeMission(mission), {
      knownAssets: diskAssets,
    });
    expect(reread.ok).toBe(true);
    if (!reread.ok) return;
    expect(reread.warnings).toEqual([]);

    const runner = await startRunner(reread.mission);
    expect(runner.log.filter((entry) => entry.kind !== "info")).toEqual([]);
  });
});
