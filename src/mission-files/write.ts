import {
  definitionFor,
  type ActionDeclaration,
  type FloorTile,
  type Mission,
  type ObjectDefinition,
  type ObjectInstance,
  type PartDefinition,
  type PartLight,
  type Position,
  type PropertyDeclaration,
  type PropertyValue,
  type ShapeDefinition,
} from "../simulation/index.ts";
import { isPlainObject } from "./primitives.ts";

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedKeys(record: Readonly<Record<string, unknown>>): string[] {
  return Object.keys(record).toSorted(compareKeys);
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys(value)) {
      out[key] = canonicalValue(value[key]);
    }
    return out;
  }
  return value;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return (
      keysA.length === keysB.length &&
      keysA.every((key) => key in b && deepEqual(a[key], b[key]))
    );
  }
  return false;
}

function writePosition(pos: Position) {
  return { x: pos.x, y: pos.y, z: pos.z };
}

function writeShape(shape: ShapeDefinition) {
  return {
    kind: shape.kind,
    position: writePosition(shape.position),
    rotation: shape.rotation,
    size: writePosition(shape.size),
  };
}

function writePartLight(light: PartLight | null) {
  if (light === null) return null;
  return {
    color: light.color,
    strength: light.strength,
    range: light.range,
    flashing: light.flashing,
  };
}

function writePart(part: PartDefinition) {
  return {
    position: writePosition(part.position),
    rotation: part.rotation,
    model: part.model,
    shapes: part.shapes.map(writeShape),
    blocks: part.blocks,
    blocksView: part.blocksView,
    walkable: part.walkable,
    routesLeadThrough: part.routesLeadThrough,
    floorType: part.floorType,
    light: writePartLight(part.light),
  };
}

function writePropertyDeclaration(decl: PropertyDeclaration) {
  if (decl.type === "choice") {
    return {
      type: decl.type,
      options: [...decl.options],
      default: decl.default,
    };
  }
  return {
    type: decl.type,
    default: Array.isArray(decl.default) ? [...decl.default] : decl.default,
  };
}

function writePropertyDeclarations(
  declarations: Readonly<Record<string, PropertyDeclaration>>,
) {
  const out: Record<string, unknown> = {};
  for (const key of sortedKeys(declarations)) {
    const decl = declarations[key];
    if (decl) out[key] = writePropertyDeclaration(decl);
  }
  return out;
}

function writeAction(action: ActionDeclaration) {
  return {
    label: action.label,
    player: action.player,
    available: action.available,
    values: writePropertyDeclarations(action.values),
  };
}

function writeDefinition(def: ObjectDefinition) {
  const parts: Record<string, unknown> = {};
  for (const key of sortedKeys(def.parts)) {
    const part = def.parts[key];
    if (part) parts[key] = writePart(part);
  }
  const actions: Record<string, unknown> = {};
  for (const key of sortedKeys(def.actions)) {
    const action = def.actions[key];
    if (action) actions[key] = writeAction(action);
  }
  return {
    name: def.name,
    ...(def.origin
      ? { origin: { name: def.origin.name, version: def.origin.version } }
      : {}),
    parts,
    builtIn: canonicalValue(def.builtIn),
    properties: writePropertyDeclarations(def.properties),
    actions,
    code: [...def.code],
  };
}

function writeInstanceBuiltIn(
  instance: ObjectInstance,
  definition: ObjectDefinition | undefined,
): Record<string, unknown> | undefined {
  const diff: Record<string, unknown> = {};
  for (const key of sortedKeys(instance.builtIn)) {
    const value = instance.builtIn[key];
    if (!definition || !deepEqual(value, definition.builtIn[key])) {
      diff[key] = canonicalValue(value);
    }
  }
  return Object.keys(diff).length > 0 ? diff : undefined;
}

function writeInstanceProperties(
  instance: ObjectInstance,
  definition: ObjectDefinition | undefined,
): Record<string, PropertyValue> | undefined {
  const diff: Record<string, PropertyValue> = {};
  for (const key of sortedKeys(instance.properties)) {
    const value = instance.properties[key];
    if (value === undefined) continue;
    const decl = definition?.properties[key];
    if (!decl || !deepEqual(value, decl.default)) {
      diff[key] = Array.isArray(value) ? [...value] : value;
    }
  }
  return Object.keys(diff).length > 0 ? diff : undefined;
}

function writeInstanceAvailable(
  instance: ObjectInstance,
  definition: ObjectDefinition | undefined,
): Record<string, boolean> | undefined {
  const diff: Record<string, boolean> = {};
  for (const key of sortedKeys(instance.available)) {
    const enabled = instance.available[key];
    if (enabled === undefined) continue;
    const decl = definition?.actions[key];
    if (!decl || enabled !== decl.available) {
      diff[key] = enabled;
    }
  }
  return Object.keys(diff).length > 0 ? diff : undefined;
}

function writeObject(instance: ObjectInstance, mission: Mission) {
  const definition = definitionFor(mission, instance.definition);
  const builtIn = writeInstanceBuiltIn(instance, definition);
  const properties = writeInstanceProperties(instance, definition);
  const available = writeInstanceAvailable(instance, definition);

  return {
    id: instance.id,
    definition: instance.definition,
    ...(definition === undefined || instance.name !== definition.name
      ? { name: instance.name }
      : {}),
    ...(instance.tags.length > 0 ? { tags: [...instance.tags] } : {}),
    position: writePosition(instance.position),
    rotation: instance.rotation,
    ...(!instance.visible ? { visible: false } : {}),
    ...(builtIn ? { builtIn } : {}),
    ...(properties ? { properties } : {}),
    ...(available ? { available } : {}),
  };
}

function writeTile(tile: FloorTile) {
  return {
    x: tile.x,
    z: tile.z,
    type: tile.type,
    rotation: tile.rotation,
  };
}

/**
 * Serializes a Mission to canonical JSON: fixed field order, one value per line,
 * Object Code as a list of lines, and optional instance defaults omitted.
 */
export function writeMission(mission: Mission): string {
  const definitions: Record<string, unknown> = {};
  for (const key of sortedKeys(mission.definitions)) {
    const def = mission.definitions[key];
    if (def) definitions[key] = writeDefinition(def);
  }

  const output = {
    formatVersion: mission.formatVersion,
    id: mission.id,
    title: mission.title,
    description: mission.description,
    goal: mission.goal,
    author: mission.author,
    ...(mission.basedOn
      ? {
          basedOn: {
            id: mission.basedOn.id,
            title: mission.basedOn.title,
            author: mission.basedOn.author,
          },
        }
      : {}),
    bounds: {
      minX: mission.bounds.minX,
      minZ: mission.bounds.minZ,
      maxX: mission.bounds.maxX,
      maxZ: mission.bounds.maxZ,
    },
    ...(mission.backgroundSound
      ? { backgroundSound: mission.backgroundSound }
      : {}),
    light: {
      surroundings: {
        color: mission.light.surroundings.color,
        strength: mission.light.surroundings.strength,
      },
      main: {
        direction: writePosition(mission.light.main.direction),
        color: mission.light.main.color,
        strength: mission.light.main.strength,
      },
    },
    floor: {
      type: mission.floor.type,
      tiles: mission.floor.tiles.map(writeTile),
    },
    definitions,
    objects: mission.objects.map((instance) => writeObject(instance, mission)),
  };

  return `${JSON.stringify(output, null, 2)}\n`;
}
