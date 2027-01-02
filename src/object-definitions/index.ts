import type {
  ActionDeclaration,
  ObjectDefinition,
  PartDefinition,
  PropertyDeclaration,
  ShapeDefinition,
} from "../simulation/index.ts";
import {
  SLIDING_DOOR_DEFINITION,
  THREE_LEAF_DOOR_DEFINITION,
} from "./doors.ts";
import {
  BUTTON_DEFINITION,
  LIGHT_DEFINITION,
  SIREN_DEFINITION,
} from "./fixtures.ts";

export type ReadyMadeDefinitionId =
  | "button"
  | "sliding-door"
  | "three-leaf-door"
  | "siren"
  | "light"
  | "wall-1m"
  | "wall-2m"
  | "wall-4m";

export const READY_MADE_DEFINITION_IDS: readonly ReadyMadeDefinitionId[] = [
  "button",
  "sliding-door",
  "three-leaf-door",
  "siren",
  "light",
  "wall-1m",
  "wall-2m",
  "wall-4m",
];

export interface ReadyMadeDefinition {
  readonly id: ReadyMadeDefinitionId;
  readonly version: number;
  readonly definition: ObjectDefinition;
}

const WALL_HEIGHT = 3;
const WALL_THICKNESS = 0.3;

function buildWallDefinition(
  id: "wall-1m" | "wall-2m" | "wall-4m",
  length: number,
): ReadyMadeDefinition {
  const version = 1;
  return {
    id,
    version,
    definition: {
      name: `Wall ${length} m`,
      origin: { name: id, version },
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
    },
  };
}

/** Ready-made Object Definitions shipped with the game, each kept with its version. */
export const READY_MADE_DEFINITIONS: readonly ReadyMadeDefinition[] = [
  { id: "button", version: 1, definition: BUTTON_DEFINITION },
  { id: "sliding-door", version: 1, definition: SLIDING_DOOR_DEFINITION },
  {
    id: "three-leaf-door",
    version: 1,
    definition: THREE_LEAF_DOOR_DEFINITION,
  },
  { id: "siren", version: 1, definition: SIREN_DEFINITION },
  { id: "light", version: 1, definition: LIGHT_DEFINITION },
  buildWallDefinition("wall-1m", 1),
  buildWallDefinition("wall-2m", 2),
  buildWallDefinition("wall-4m", 4),
];

const DEFINITIONS_BY_ID: ReadonlyMap<string, ReadyMadeDefinition> = new Map(
  READY_MADE_DEFINITIONS.map((entry) => [entry.id, entry]),
);

function cloneShape(shape: ShapeDefinition): ShapeDefinition {
  return {
    kind: shape.kind,
    position: { ...shape.position },
    rotation: shape.rotation,
    size: { ...shape.size },
  };
}

function clonePart(part: PartDefinition): PartDefinition {
  return {
    position: { ...part.position },
    rotation: part.rotation,
    model: part.model,
    shapes: part.shapes.map(cloneShape),
    blocks: part.blocks,
    blocksView: part.blocksView,
    walkable: part.walkable,
    routesLeadThrough: part.routesLeadThrough,
    floorType: part.floorType,
    light: part.light ? { ...part.light } : null,
  };
}

function clonePropertyDeclaration(
  decl: PropertyDeclaration,
): PropertyDeclaration {
  if (decl.type === "choice") {
    return {
      type: "choice",
      options: [...decl.options],
      default: decl.default,
    };
  }
  if (decl.type === "references") {
    return { type: "references", default: [...decl.default] };
  }
  return { ...decl };
}

function clonePropertyDeclarations(
  record: Readonly<Record<string, PropertyDeclaration>>,
): Record<string, PropertyDeclaration> {
  const copy: Record<string, PropertyDeclaration> = {};
  for (const [key, decl] of Object.entries(record)) {
    copy[key] = clonePropertyDeclaration(decl);
  }
  return copy;
}

function cloneAction(action: ActionDeclaration): ActionDeclaration {
  return {
    label: action.label,
    player: action.player,
    available: action.available,
    values: clonePropertyDeclarations(action.values),
  };
}

function cloneDefinition(def: ObjectDefinition): ObjectDefinition {
  const parts: Record<string, PartDefinition> = {};
  for (const [name, part] of Object.entries(def.parts)) {
    parts[name] = clonePart(part);
  }
  const actions: Record<string, ActionDeclaration> = {};
  for (const [name, action] of Object.entries(def.actions)) {
    actions[name] = cloneAction(action);
  }
  return {
    name: def.name,
    ...(def.origin ? { origin: { ...def.origin } } : {}),
    parts,
    builtIn: structuredClone(def.builtIn),
    properties: clonePropertyDeclarations(def.properties),
    actions,
    code: [...def.code],
  };
}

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
  return cloneDefinition(entry.definition);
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
