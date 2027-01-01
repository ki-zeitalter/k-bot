import {
  ANDROID_DEFINITION,
  ANDROID_DEFINITION_ID,
  definitionFor,
  type ActionDeclaration,
  type Bounds,
  type DefinitionOrigin,
  type FloorTile,
  type LogEntry,
  type Mission,
  type MissionFloor,
  type MissionLight,
  type MissionOrigin,
  type ObjectDefinition,
  type ObjectInstance,
  type PartDefinition,
  type PartLight,
  type Position,
  type PropertyDeclaration,
  type PropertyValue,
  type ShapeDefinition,
  type TileRotation,
} from "../simulation/index.ts";

export const CURRENT_FORMAT_VERSION = 1;

export type ReadMissionResult =
  | {
      readonly ok: true;
      readonly mission: Mission;
      readonly warnings: readonly LogEntry[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly string[];
    };

export interface UsedAssets {
  readonly models: ReadonlySet<string>;
  readonly sounds: ReadonlySet<string>;
}

type JsonObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isTileRotation(value: unknown): value is TileRotation {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

function readPosition(
  value: unknown,
  path: string,
  errors: string[],
): Position | undefined {
  if (!isPlainObject(value)) {
    errors.push(`${path}: must be an object with x, y, z`);
    return undefined;
  }
  const { x, y, z } = value;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) {
    errors.push(`${path}: x, y, z must be finite numbers`);
    return undefined;
  }
  return { x, y, z };
}

function readBounds(value: unknown, errors: string[]): Bounds | undefined {
  if (!isPlainObject(value)) {
    errors.push("bounds: must be an object");
    return undefined;
  }
  const { minX, minZ, maxX, maxZ } = value;
  if (
    !isInteger(minX) ||
    !isInteger(minZ) ||
    !isInteger(maxX) ||
    !isInteger(maxZ)
  ) {
    errors.push("bounds: minX, minZ, maxX, maxZ must be whole meters");
    return undefined;
  }
  const bounds: Bounds = { minX, minZ, maxX, maxZ };
  if (bounds.minX >= bounds.maxX || bounds.minZ >= bounds.maxZ) {
    errors.push("bounds: minX must be less than maxX and minZ less than maxZ");
    return undefined;
  }
  return bounds;
}

function readBasedOn(
  value: unknown,
  errors: string[],
): MissionOrigin | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) {
    errors.push("basedOn: must be an object");
    return undefined;
  }
  const { id, title, author } = value;
  if (
    typeof id !== "string" ||
    typeof title !== "string" ||
    typeof author !== "string"
  ) {
    errors.push("basedOn: id, title and author must be strings");
    return undefined;
  }
  return { id, title, author };
}

function readLight(value: unknown, errors: string[]): MissionLight | undefined {
  if (!isPlainObject(value)) {
    errors.push("light: must be an object");
    return undefined;
  }
  const { surroundings, main } = value;
  if (!isPlainObject(surroundings)) {
    errors.push("light.surroundings: must be an object");
    return undefined;
  }
  if (
    !isNonEmptyString(surroundings["color"]) ||
    !isFiniteNumber(surroundings["strength"]) ||
    surroundings["strength"] < 0
  ) {
    errors.push(
      "light.surroundings: color must be a string and strength a non-negative number",
    );
    return undefined;
  }
  if (!isPlainObject(main)) {
    errors.push("light.main: must be an object");
    return undefined;
  }
  const direction = readPosition(
    main["direction"],
    "light.main.direction",
    errors,
  );
  if (
    !direction ||
    !isNonEmptyString(main["color"]) ||
    !isFiniteNumber(main["strength"]) ||
    main["strength"] < 0
  ) {
    if (
      !isNonEmptyString(main["color"]) ||
      !isFiniteNumber(main["strength"]) ||
      main["strength"] < 0
    ) {
      errors.push(
        "light.main: color must be a string and strength a non-negative number",
      );
    }
    return undefined;
  }
  return {
    surroundings: {
      color: surroundings["color"],
      strength: surroundings["strength"],
    },
    main: {
      direction,
      color: main["color"],
      strength: main["strength"],
    },
  };
}

function readFloor(value: unknown, errors: string[]): MissionFloor | undefined {
  if (!isPlainObject(value)) {
    errors.push("floor: must be an object");
    return undefined;
  }
  const { type, tiles } = value;
  if (!isNonEmptyString(type)) {
    errors.push("floor.type: must be a non-empty string");
    return undefined;
  }
  if (!Array.isArray(tiles)) {
    errors.push("floor.tiles: must be an array");
    return undefined;
  }
  const parsedTiles: FloorTile[] = [];
  for (let i = 0; i < tiles.length; i++) {
    const tile: unknown = tiles[i];
    const path = `floor.tiles[${i}]`;
    if (!isPlainObject(tile)) {
      errors.push(`${path}: must be an object`);
      continue;
    }
    const { x, z, type: tileType, rotation } = tile;
    if (
      !isInteger(x) ||
      !isInteger(z) ||
      !isNonEmptyString(tileType) ||
      !isTileRotation(rotation)
    ) {
      errors.push(
        `${path}: x and z must be integers, type a string, rotation one of 0, 90, 180, 270`,
      );
      continue;
    }
    parsedTiles.push({
      x,
      z,
      type: tileType,
      rotation,
    });
  }
  return { type, tiles: parsedTiles };
}

function readPartLight(
  value: unknown,
  path: string,
  errors: string[],
): PartLight | null {
  if (value === null) return null;
  if (!isPlainObject(value)) {
    errors.push(`${path}: must be an object or null`);
    return null;
  }
  const { color, strength, range, flashing } = value;
  if (
    !isNonEmptyString(color) ||
    !isFiniteNumber(strength) ||
    strength < 0 ||
    !isFiniteNumber(range) ||
    range < 0 ||
    typeof flashing !== "boolean"
  ) {
    errors.push(
      `${path}: must have color (string), strength (>= 0), range (>= 0), flashing (boolean)`,
    );
    return null;
  }
  return { color, strength, range, flashing };
}

function readShapes(
  value: unknown,
  path: string,
  errors: string[],
): ShapeDefinition[] {
  if (!Array.isArray(value)) {
    errors.push(`${path}: must be an array`);
    return [];
  }
  const shapes: ShapeDefinition[] = [];
  for (let i = 0; i < value.length; i++) {
    const raw: unknown = value[i];
    const shapePath = `${path}[${i}]`;
    if (!isPlainObject(raw)) {
      errors.push(`${shapePath}: must be an object`);
      continue;
    }
    const kind = raw["kind"];
    if (kind !== "box" && kind !== "wedge") {
      errors.push(`${shapePath}.kind: must be "box" or "wedge"`);
      continue;
    }
    const position = readPosition(
      raw["position"],
      `${shapePath}.position`,
      errors,
    );
    const size = readPosition(raw["size"], `${shapePath}.size`, errors);
    const rotation = raw["rotation"];
    if (!isFiniteNumber(rotation)) {
      errors.push(`${shapePath}.rotation: must be a finite number`);
      continue;
    }
    if (!position || !size) continue;
    if (size.x <= 0 || size.y <= 0 || size.z <= 0) {
      errors.push(`${shapePath}.size: x, y, z must be positive`);
      continue;
    }
    shapes.push({ kind, position, rotation, size });
  }
  return shapes;
}

function readPart(
  value: unknown,
  path: string,
  errors: string[],
): PartDefinition | undefined {
  if (!isPlainObject(value)) {
    errors.push(`${path}: must be an object`);
    return undefined;
  }
  const position = readPosition(value["position"], `${path}.position`, errors);
  const rotation = value["rotation"];
  if (!isFiniteNumber(rotation)) {
    errors.push(`${path}.rotation: must be a finite number`);
  }
  const model = value["model"];
  if (model !== null && !isNonEmptyString(model)) {
    errors.push(`${path}.model: must be a non-empty string or null`);
  }
  const shapes = readShapes(value["shapes"], `${path}.shapes`, errors);
  const blocks = value["blocks"];
  const blocksView = value["blocksView"];
  const walkable = value["walkable"];
  const routesLeadThrough = value["routesLeadThrough"];
  if (
    typeof blocks !== "boolean" ||
    typeof blocksView !== "boolean" ||
    typeof walkable !== "boolean" ||
    typeof routesLeadThrough !== "boolean"
  ) {
    errors.push(
      `${path}: blocks, blocksView, walkable and routesLeadThrough must be booleans`,
    );
  }
  const floorType = value["floorType"];
  if (floorType !== null && !isNonEmptyString(floorType)) {
    errors.push(`${path}.floorType: must be a non-empty string or null`);
  }
  const light = readPartLight(value["light"], `${path}.light`, errors);

  if (
    !position ||
    !isFiniteNumber(rotation) ||
    (model !== null && !isNonEmptyString(model)) ||
    typeof blocks !== "boolean" ||
    typeof blocksView !== "boolean" ||
    typeof walkable !== "boolean" ||
    typeof routesLeadThrough !== "boolean" ||
    (floorType !== null && !isNonEmptyString(floorType))
  ) {
    return undefined;
  }
  return {
    position,
    rotation,
    model,
    shapes,
    blocks,
    blocksView,
    walkable,
    routesLeadThrough,
    floorType,
    light,
  };
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function readPropertyDeclaration(
  value: unknown,
  path: string,
  errors: string[],
): PropertyDeclaration | undefined {
  if (!isPlainObject(value)) {
    errors.push(`${path}: must be an object`);
    return undefined;
  }
  const type = value["type"];
  const def = value["default"];
  switch (type) {
    case "number":
      if (!isFiniteNumber(def)) {
        errors.push(`${path}.default: must be a finite number`);
        return undefined;
      }
      return { type, default: def };
    case "text":
    case "color":
      if (typeof def !== "string") {
        errors.push(`${path}.default: must be a string`);
        return undefined;
      }
      return { type, default: def };
    case "yes/no":
      if (typeof def !== "boolean") {
        errors.push(`${path}.default: must be a boolean`);
        return undefined;
      }
      return { type, default: def };
    case "choice": {
      const options = value["options"];
      if (!isStringArray(options) || options.length === 0) {
        errors.push(`${path}.options: must be a non-empty array of strings`);
        return undefined;
      }
      if (typeof def !== "string" || !options.includes(def)) {
        errors.push(`${path}.default: must be one of the declared options`);
        return undefined;
      }
      return { type, options, default: def };
    }
    case "asset":
    case "reference":
      if (def !== null && typeof def !== "string") {
        errors.push(`${path}.default: must be a string or null`);
        return undefined;
      }
      return { type, default: def };
    case "references":
      if (!isStringArray(def)) {
        errors.push(`${path}.default: must be an array of strings`);
        return undefined;
      }
      return { type, default: def };
    default:
      errors.push(`${path}.type: unknown property type`);
      return undefined;
  }
}

function matchesPropertyType(
  declaration: PropertyDeclaration,
  value: unknown,
): value is PropertyValue {
  switch (declaration.type) {
    case "number":
      return isFiniteNumber(value);
    case "text":
    case "color":
      return typeof value === "string";
    case "yes/no":
      return typeof value === "boolean";
    case "choice":
      return typeof value === "string" && declaration.options.includes(value);
    case "asset":
    case "reference":
      return value === null || typeof value === "string";
    case "references":
      return isStringArray(value);
  }
  return false;
}

function readPropertyDeclarations(
  value: unknown,
  path: string,
  errors: string[],
): Record<string, PropertyDeclaration> {
  if (!isPlainObject(value)) {
    errors.push(`${path}: must be an object`);
    return {};
  }
  const properties: Record<string, PropertyDeclaration> = {};
  for (const [key, entry] of Object.entries(value)) {
    const parsed = readPropertyDeclaration(entry, `${path}.${key}`, errors);
    if (parsed) properties[key] = parsed;
  }
  return properties;
}

function readActions(
  value: unknown,
  path: string,
  errors: string[],
): Record<string, ActionDeclaration> {
  if (!isPlainObject(value)) {
    errors.push(`${path}: must be an object`);
    return {};
  }
  const actions: Record<string, ActionDeclaration> = {};
  for (const [key, raw] of Object.entries(value)) {
    const actionPath = `${path}.${key}`;
    if (!isPlainObject(raw)) {
      errors.push(`${actionPath}: must be an object`);
      continue;
    }
    const label = raw["label"];
    const player = raw["player"];
    const available = raw["available"];
    if (
      typeof label !== "string" ||
      typeof player !== "boolean" ||
      typeof available !== "boolean"
    ) {
      errors.push(
        `${actionPath}: label must be a string, player and available booleans`,
      );
      continue;
    }
    const values = readPropertyDeclarations(
      raw["values"],
      `${actionPath}.values`,
      errors,
    );
    actions[key] = { label, player, available, values };
  }
  return actions;
}

function readDefinitionOrigin(
  value: unknown,
  path: string,
  errors: string[],
): DefinitionOrigin | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) {
    errors.push(`${path}: must be an object`);
    return undefined;
  }
  const { name, version } = value;
  if (!isNonEmptyString(name) || !isInteger(version) || version < 1) {
    errors.push(
      `${path}: name must be a non-empty string and version a positive integer`,
    );
    return undefined;
  }
  return { name, version };
}

function readDefinition(
  value: unknown,
  path: string,
  errors: string[],
): ObjectDefinition | undefined {
  if (!isPlainObject(value)) {
    errors.push(`${path}: must be an object`);
    return undefined;
  }
  const name = value["name"];
  if (!isNonEmptyString(name)) {
    errors.push(`${path}.name: must be a non-empty string`);
  }
  const origin = readDefinitionOrigin(
    value["origin"],
    `${path}.origin`,
    errors,
  );

  const rawParts = value["parts"];
  const parts: Record<string, PartDefinition> = {};
  if (!isPlainObject(rawParts)) {
    errors.push(`${path}.parts: must be an object`);
  } else {
    for (const [partName, rawPart] of Object.entries(rawParts)) {
      const part = readPart(rawPart, `${path}.parts.${partName}`, errors);
      if (part) parts[partName] = part;
    }
  }

  const builtIn = value["builtIn"];
  if (!isPlainObject(builtIn)) {
    errors.push(`${path}.builtIn: must be an object`);
  }

  const properties = readPropertyDeclarations(
    value["properties"],
    `${path}.properties`,
    errors,
  );
  const actions = readActions(value["actions"], `${path}.actions`, errors);

  const code = value["code"];
  if (!isStringArray(code)) {
    errors.push(`${path}.code: must be an array of strings`);
  }

  if (
    !isNonEmptyString(name) ||
    !isPlainObject(builtIn) ||
    !isStringArray(code)
  ) {
    return undefined;
  }

  return {
    name,
    ...(origin ? { origin } : {}),
    parts,
    builtIn: { ...builtIn },
    properties,
    actions,
    code: [...code],
  };
}

function readDefinitions(
  value: unknown,
  errors: string[],
): Record<string, ObjectDefinition> {
  if (!isPlainObject(value)) {
    errors.push("definitions: must be an object");
    return {};
  }
  const definitions: Record<string, ObjectDefinition> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (key === ANDROID_DEFINITION_ID) {
      errors.push(
        `definitions.${ANDROID_DEFINITION_ID}: the android definition belongs to the game and must not be in the file`,
      );
      continue;
    }
    const def = readDefinition(raw, `definitions.${key}`, errors);
    if (def) definitions[key] = def;
  }
  return definitions;
}

function readObjects(
  value: unknown,
  definitions: Readonly<Record<string, ObjectDefinition>>,
  errors: string[],
  warnings: LogEntry[],
): ObjectInstance[] {
  if (!Array.isArray(value)) {
    errors.push("objects: must be an array");
    return [];
  }

  const seenIds = new Set<string>();
  const instances: ObjectInstance[] = [];
  let androidCount = 0;

  for (let i = 0; i < value.length; i++) {
    const raw: unknown = value[i];
    const path = `objects[${i}]`;
    if (!isPlainObject(raw)) {
      errors.push(`${path}: must be an object`);
      continue;
    }

    const id = raw["id"];
    if (!isNonEmptyString(id)) {
      errors.push(`${path}.id: must be a non-empty string`);
      continue;
    }
    if (seenIds.has(id)) {
      errors.push(`${path}.id: duplicate object id "${id}"`);
      continue;
    }
    seenIds.add(id);

    const defId = raw["definition"];
    if (!isNonEmptyString(defId)) {
      errors.push(`${path}.definition: must be a non-empty string`);
      continue;
    }
    const definition =
      defId === ANDROID_DEFINITION_ID ? ANDROID_DEFINITION : definitions[defId];
    if (!definition) {
      errors.push(`${path}.definition: unknown definition "${defId}"`);
      continue;
    }
    if (defId === ANDROID_DEFINITION_ID) androidCount += 1;

    const position = readPosition(raw["position"], `${path}.position`, errors);
    if (!position) continue;

    const rawName = raw["name"];
    if (rawName !== undefined && typeof rawName !== "string") {
      errors.push(`${path}.name: must be a string`);
      continue;
    }
    const rawTags = raw["tags"];
    if (rawTags !== undefined && !isStringArray(rawTags)) {
      errors.push(`${path}.tags: must be an array of strings`);
      continue;
    }
    const rawRotation = raw["rotation"];
    if (rawRotation !== undefined && !isFiniteNumber(rawRotation)) {
      errors.push(`${path}.rotation: must be a finite number`);
      continue;
    }
    const rawVisible = raw["visible"];
    if (rawVisible !== undefined && typeof rawVisible !== "boolean") {
      errors.push(`${path}.visible: must be a boolean`);
      continue;
    }
    const rawBuiltIn = raw["builtIn"];
    if (rawBuiltIn !== undefined && !isPlainObject(rawBuiltIn)) {
      errors.push(`${path}.builtIn: must be an object`);
      continue;
    }
    const rawProperties = raw["properties"];
    if (rawProperties !== undefined && !isPlainObject(rawProperties)) {
      errors.push(`${path}.properties: must be an object`);
      continue;
    }
    const rawAvailable = raw["available"];
    if (
      rawAvailable !== undefined &&
      (!isPlainObject(rawAvailable) ||
        Object.values(rawAvailable).some((entry) => typeof entry !== "boolean"))
    ) {
      errors.push(`${path}.available: must be an object of booleans`);
      continue;
    }

    const resolvedProperties: Record<string, PropertyValue> = {};
    for (const [propName, decl] of Object.entries(definition.properties)) {
      resolvedProperties[propName] = Array.isArray(decl.default)
        ? [...decl.default]
        : decl.default;
    }
    if (rawProperties) {
      for (const [propName, propValue] of Object.entries(rawProperties)) {
        const decl = definition.properties[propName];
        if (!decl) {
          warnings.push({
            step: 0,
            kind: "warning",
            text: `Unknown property "${propName}" on object "${id}"`,
            object: id,
            definition: defId,
          });
          continue;
        }
        if (!matchesPropertyType(decl, propValue)) {
          errors.push(
            `${path}.properties.${propName}: value does not match declared type "${decl.type}"`,
          );
          continue;
        }
        resolvedProperties[propName] = Array.isArray(propValue)
          ? [...propValue]
          : propValue;
      }
    }

    const resolvedAvailable: Record<string, boolean> = {};
    for (const [actionName, decl] of Object.entries(definition.actions)) {
      resolvedAvailable[actionName] = decl.available;
    }
    if (rawAvailable) {
      for (const [actionName, enabled] of Object.entries(rawAvailable)) {
        if (typeof enabled === "boolean") {
          resolvedAvailable[actionName] = enabled;
        }
      }
    }

    instances.push({
      id,
      definition: defId,
      name: rawName ?? definition.name,
      tags: rawTags ? [...rawTags] : [],
      position,
      rotation: rawRotation ?? 0,
      visible: rawVisible ?? true,
      builtIn: { ...definition.builtIn, ...rawBuiltIn },
      properties: resolvedProperties,
      available: resolvedAvailable,
    });
  }

  if (androidCount === 0) {
    errors.push(
      `objects: Mission must have exactly one "${ANDROID_DEFINITION_ID}" instance, found 0`,
    );
  } else if (androidCount > 1) {
    errors.push(
      `objects: Mission must have exactly one "${ANDROID_DEFINITION_ID}" instance, found ${androidCount}`,
    );
  }

  // Validate reference targets as warnings (wrong detail, not wrong structure).
  for (const instance of instances) {
    const definition =
      instance.definition === ANDROID_DEFINITION_ID
        ? ANDROID_DEFINITION
        : definitions[instance.definition];
    if (!definition) continue;
    for (const [propName, decl] of Object.entries(definition.properties)) {
      const propValue = instance.properties[propName];
      if (
        decl.type === "reference" &&
        typeof propValue === "string" &&
        !seenIds.has(propValue)
      ) {
        warnings.push({
          step: 0,
          kind: "warning",
          text: `Property "${propName}" refers to unknown object "${propValue}"`,
          object: instance.id,
          definition: instance.definition,
        });
      } else if (decl.type === "references" && Array.isArray(propValue)) {
        for (const target of propValue) {
          if (!seenIds.has(target)) {
            warnings.push({
              step: 0,
              kind: "warning",
              text: `Property "${propName}" refers to unknown object "${target}"`,
              object: instance.id,
              definition: instance.definition,
            });
          }
        }
      }
    }
  }

  return instances;
}

/** Reads and validates a Mission file (JSON string or parsed object). */
export function readMission(source: unknown): ReadMissionResult {
  let raw: unknown = source;
  if (typeof source === "string") {
    try {
      raw = JSON.parse(source);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, errors: [`Invalid JSON: ${detail}`] };
    }
  }

  if (!isPlainObject(raw)) {
    return { ok: false, errors: ["Mission file must be a JSON object"] };
  }

  const formatVersion = raw["formatVersion"];
  if (!isInteger(formatVersion)) {
    return {
      ok: false,
      errors: ["formatVersion: must be an integer"],
    };
  }
  if (formatVersion > CURRENT_FORMAT_VERSION) {
    return {
      ok: false,
      errors: [
        `formatVersion: version ${formatVersion} is newer than supported version ${CURRENT_FORMAT_VERSION}`,
      ],
    };
  }
  if (formatVersion < CURRENT_FORMAT_VERSION) {
    return {
      ok: false,
      errors: [`formatVersion: unsupported older version ${formatVersion}`],
    };
  }

  const errors: string[] = [];
  const warnings: LogEntry[] = [];

  const id = raw["id"];
  const title = raw["title"];
  const description = raw["description"];
  const goal = raw["goal"];
  const author = raw["author"];

  if (!isNonEmptyString(id)) errors.push("id: must be a non-empty string");
  if (!isNonEmptyString(title))
    errors.push("title: must be a non-empty string");
  if (typeof description !== "string")
    errors.push("description: must be a string");
  if (typeof goal !== "string") errors.push("goal: must be a string");
  if (typeof author !== "string") errors.push("author: must be a string");

  const basedOn = readBasedOn(raw["basedOn"], errors);
  const bounds = readBounds(raw["bounds"], errors);

  const rawBackgroundSound = raw["backgroundSound"];
  let backgroundSound: string | undefined;
  if (rawBackgroundSound !== undefined && rawBackgroundSound !== null) {
    if (!isNonEmptyString(rawBackgroundSound)) {
      errors.push("backgroundSound: must be a non-empty string");
    } else {
      backgroundSound = rawBackgroundSound;
    }
  }

  const light = readLight(raw["light"], errors);
  const floor = readFloor(raw["floor"], errors);
  const definitions = readDefinitions(raw["definitions"], errors);
  const objects = readObjects(raw["objects"], definitions, errors, warnings);

  if (
    errors.length > 0 ||
    !isNonEmptyString(id) ||
    !isNonEmptyString(title) ||
    typeof description !== "string" ||
    typeof goal !== "string" ||
    typeof author !== "string" ||
    !bounds ||
    !light ||
    !floor
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    mission: {
      formatVersion: 1,
      id,
      title,
      description,
      goal,
      author,
      ...(basedOn ? { basedOn } : {}),
      bounds,
      ...(backgroundSound ? { backgroundSound } : {}),
      light,
      floor,
      definitions,
      objects,
    },
    warnings,
  };
}

/** Lists all Assets that must be loaded before starting a Mission. */
export function collectUsedAssets(mission: Mission): UsedAssets {
  const models = new Set<string>();
  const sounds = new Set<string>(["landing"]);

  if (mission.backgroundSound) sounds.add(mission.backgroundSound);

  const usedDefinitions = new Set<string>();
  for (const instance of mission.objects) {
    usedDefinitions.add(instance.definition);
  }

  for (const defId of usedDefinitions) {
    const def = definitionFor(mission, defId);
    if (!def) continue;
    for (const part of Object.values(def.parts)) {
      if (part.model) models.add(part.model);
    }
  }

  return { models, sounds };
}
