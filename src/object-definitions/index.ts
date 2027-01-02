import type { ObjectDefinition } from "../simulation/index.ts";
import {
  SLIDING_DOOR_DEFINITION,
  THREE_LEAF_DOOR_DEFINITION,
} from "./doors.ts";
import {
  BUTTON_DEFINITION,
  LIGHT_DEFINITION,
  SIREN_DEFINITION,
} from "./fixtures.ts";

export const READY_MADE_DEFINITION_IDS = [
  "button",
  "sliding-door",
  "three-leaf-door",
  "siren",
  "light",
  "wall-1m",
  "wall-2m",
  "wall-4m",
] as const;

export type ReadyMadeDefinitionId = (typeof READY_MADE_DEFINITION_IDS)[number];

export interface ReadyMadeDefinition {
  readonly id: ReadyMadeDefinitionId;
  readonly version: number;
  readonly definition: ObjectDefinition;
}

const WALL_HEIGHT = 3;
const WALL_THICKNESS = 0.3;

function readyMade(
  id: ReadyMadeDefinitionId,
  version: number,
  definition: ObjectDefinition,
): ReadyMadeDefinition {
  return {
    id,
    version,
    definition: {
      ...definition,
      origin: { name: id, version },
    },
  };
}

function buildWallDefinition(
  id: "wall-1m" | "wall-2m" | "wall-4m",
  length: number,
): ReadyMadeDefinition {
  return readyMade(id, 1, {
    name: `Wall ${length} m`,
    parts: {
      wall: {
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
        model: id,
        shapes: [
          {
            kind: "box",
            position: { x: 0, y: WALL_HEIGHT / 2, z: 0 },
            rotation: 0,
            size: { x: length, y: WALL_HEIGHT, z: WALL_THICKNESS },
          },
        ],
        blocks: true,
        blocksView: true,
        walkable: false,
        routesLeadThrough: false,
        floorType: null,
        light: null,
      },
    },
    builtIn: {},
    properties: {},
    actions: {},
    code: [],
  });
}

/** Ready-made Object Definitions shipped with the game, each kept with its version. */
export const READY_MADE_DEFINITIONS: readonly ReadyMadeDefinition[] = [
  readyMade("button", 1, BUTTON_DEFINITION),
  readyMade("sliding-door", 1, SLIDING_DOOR_DEFINITION),
  readyMade("three-leaf-door", 1, THREE_LEAF_DOOR_DEFINITION),
  readyMade("siren", 1, SIREN_DEFINITION),
  readyMade("light", 1, LIGHT_DEFINITION),
  buildWallDefinition("wall-1m", 1),
  buildWallDefinition("wall-2m", 2),
  buildWallDefinition("wall-4m", 4),
];

const DEFINITIONS_BY_ID: ReadonlyMap<string, ReadyMadeDefinition> = new Map(
  READY_MADE_DEFINITIONS.map((entry) => [entry.id, entry]),
);

/** Looks up a ready-made Object Definition by id. */
export function getReadyMadeDefinition(
  id: string,
): ReadyMadeDefinition | undefined {
  return DEFINITIONS_BY_ID.get(id);
}

/** Returns a fresh copy of a ready-made Object Definition for a Mission, preserving its origin. */
export function copyReadyMadeDefinition(
  id: ReadyMadeDefinitionId,
): ObjectDefinition {
  const entry = DEFINITIONS_BY_ID.get(id);
  if (!entry) {
    throw new Error(`Unknown ready-made Object Definition "${id}"`);
  }
  return structuredClone(entry.definition);
}

/** Copies the named (or all) ready-made Object Definitions into a Mission's `definitions` map. */
export function copyReadyMadeDefinitions(
  ids: readonly ReadyMadeDefinitionId[] = READY_MADE_DEFINITION_IDS,
): Record<string, ObjectDefinition> {
  const copies: Record<string, ObjectDefinition> = {};
  for (const id of ids) {
    copies[id] = copyReadyMadeDefinition(id);
  }
  return copies;
}
