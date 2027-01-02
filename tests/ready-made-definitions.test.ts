import { readdirSync, readFileSync } from "node:fs";
import { Box3, Vector3 } from "three";
import { afterEach, describe, expect, test } from "vitest";
import { measure } from "../scripts/assets/model-geometry.ts";
import { readFinishedModel } from "../scripts/assets/model-files.ts";
import type { AssetKind } from "../src/asset-catalog/types.ts";
import {
  collectUsedAssets,
  readMission,
  writeMission,
  type KnownAssets,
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
  PartDefinition,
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

const diskAssets: KnownAssets = readDiskAssetCatalog();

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

function shapeUnionBox(part: PartDefinition): Box3 {
  const union = new Box3();
  for (const shape of part.shapes) {
    const halfX = shape.size.x / 2;
    const halfY = shape.size.y / 2;
    const halfZ = shape.size.z / 2;
    union.expandByPoint(
      new Vector3(
        shape.position.x - halfX,
        shape.position.y - halfY,
        shape.position.z - halfZ,
      ),
    );
    union.expandByPoint(
      new Vector3(
        shape.position.x + halfX,
        shape.position.y + halfY,
        shape.position.z + halfZ,
      ),
    );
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
    const definitions = copyReadyMadeDefinitions(WALL_IDS);
    const { mission, warnings } = buildMissionWithDefinitions(definitions, [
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
    ]);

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

    const used = collectUsedAssets(mission, readDiskAssetCatalog());
    for (const id of WALL_IDS) {
      expect(used.models.has(id)).toBe(true);
    }

    const runner = await startRunner(mission);
    expect(runner.log.filter((entry) => entry.kind !== "info")).toEqual([]);

    for (const id of WALL_IDS) {
      const def = mission.definitions[id]!;
      const part = def.parts["wall"]!;
      expect(part.blocks).toBe(true);
      expect(part.blocksView).toBe(true);
      expect(part.walkable).toBe(false);
      expect(part.routesLeadThrough).toBe(false);

      const doc = await readFinishedModel(`assets/${id}/${id}.glb`);
      const modelBox = measure(doc);
      const shapeBox = shapeUnionBox(part);
      expect(shapeBox.min.x).toBeCloseTo(modelBox.min.x, 2);
      expect(shapeBox.min.y).toBeCloseTo(modelBox.min.y, 2);
      expect(shapeBox.min.z).toBeCloseTo(modelBox.min.z, 2);
      expect(shapeBox.max.x).toBeCloseTo(modelBox.max.x, 2);
      expect(shapeBox.max.y).toBeCloseTo(modelBox.max.y, 2);
      expect(shapeBox.max.z).toBeCloseTo(modelBox.max.z, 2);
    }
  });
});
