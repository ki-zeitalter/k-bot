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

function mapSortedRecord<T, U>(
  record: Readonly<Record<string, T>>,
  transform: (value: T) => U,
): Record<string, U> {
  const out: Record<string, U> = {};
  for (const key of sortedKeys(record)) {
    const entry = record[key];
    if (entry !== undefined) out[key] = transform(entry);
  }
  return out;
}

function diffSortedRecord<T, U>(
  record: Readonly<Record<string, T>>,
  keep: (key: string, value: T) => boolean,
  transform: (value: T) => U,
): Record<string, U> | undefined {
  const diff: Record<string, U> = {};
  for (const key of sortedKeys(record)) {
    const entry = record[key];
    if (entry !== undefined && keep(key, entry)) {
      diff[key] = transform(entry);
    }
  }
  return Object.keys(diff).length > 0 ? diff : undefined;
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
  return mapSortedRecord(declarations, writePropertyDeclaration);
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
  return {
    name: def.name,
    ...(def.origin
      ? { origin: { name: def.origin.name, version: def.origin.version } }
      : {}),
    parts: mapSortedRecord(def.parts, writePart),
    builtIn: canonicalValue(def.builtIn),
    properties: writePropertyDeclarations(def.properties),
    actions: mapSortedRecord(def.actions, writeAction),
    code: [...def.code],
  };
}

function writeInstanceBuiltIn(
  instance: ObjectInstance,
  definition: ObjectDefinition | undefined,
): Record<string, unknown> | undefined {
  return diffSortedRecord(
    instance.builtIn,
    (key, value) => !definition || !deepEqual(value, definition.builtIn[key]),
    canonicalValue,
  );
}

function writeInstanceProperties(
  instance: ObjectInstance,
  definition: ObjectDefinition | undefined,
): Record<string, PropertyValue> | undefined {
  return diffSortedRecord(
    instance.properties,
    (key, value) => {
      const decl = definition?.properties[key];
      return !decl || !deepEqual(value, decl.default);
    },
    (value) => (Array.isArray(value) ? [...value] : value),
  );
}

function writeInstanceAvailable(
  instance: ObjectInstance,
  definition: ObjectDefinition | undefined,
): Record<string, boolean> | undefined {
  return diffSortedRecord(
    instance.available,
    (key, enabled) => {
      const decl = definition?.actions[key];
      return !decl || enabled !== decl.available;
    },
    (enabled) => enabled,
  );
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
  const definitions = mapSortedRecord(mission.definitions, writeDefinition);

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
