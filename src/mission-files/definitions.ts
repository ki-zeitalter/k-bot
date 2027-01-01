import {
  ANDROID_DEFINITION_ID,
  type ActionDeclaration,
  type DefinitionOrigin,
  type ObjectDefinition,
  type PartDefinition,
  type PartLight,
  type PropertyDeclaration,
  type PropertyValue,
  type ShapeDefinition,
} from "../simulation/index.ts";
import {
  isFiniteNumber,
  isInteger,
  isNonEmptyString,
  isPlainObject,
  isStringArray,
  readBooleanField,
  readFiniteField,
  readNonEmptyField,
  readNonNegativeField,
  readNullableNonEmptyField,
  readPosition,
  readStringField,
  type JsonObject,
} from "./primitives.ts";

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
  const color = readNonEmptyField(value["color"], `${path}.color`, errors);
  const strength = readNonNegativeField(
    value["strength"],
    `${path}.strength`,
    errors,
  );
  const range = readNonNegativeField(value["range"], `${path}.range`, errors);
  const flashing = readBooleanField(
    value["flashing"],
    `${path}.flashing`,
    errors,
  );
  if (
    color === undefined ||
    strength === undefined ||
    range === undefined ||
    flashing === undefined
  ) {
    return null;
  }
  return { color, strength, range, flashing };
}

function readShape(
  raw: unknown,
  path: string,
  errors: string[],
): ShapeDefinition | undefined {
  if (!isPlainObject(raw)) {
    errors.push(`${path}: must be an object`);
    return undefined;
  }
  const kind = raw["kind"];
  if (kind !== "box" && kind !== "wedge") {
    errors.push(`${path}.kind: must be "box" or "wedge"`);
    return undefined;
  }
  const position = readPosition(raw["position"], `${path}.position`, errors);
  const size = readPosition(raw["size"], `${path}.size`, errors);
  const rotation = readFiniteField(raw["rotation"], `${path}.rotation`, errors);
  if (!position || !size || rotation === undefined) return undefined;
  if (size.x <= 0 || size.y <= 0 || size.z <= 0) {
    errors.push(`${path}.size: x, y, z must be positive`);
    return undefined;
  }
  return { kind, position, rotation, size };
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
    const shape = readShape(value[i], `${path}[${i}]`, errors);
    if (shape) shapes.push(shape);
  }
  return shapes;
}

function readPartFlags(
  raw: JsonObject,
  path: string,
  errors: string[],
):
  | {
      blocks: boolean;
      blocksView: boolean;
      walkable: boolean;
      routesLeadThrough: boolean;
    }
  | undefined {
  const blocks = readBooleanField(raw["blocks"], `${path}.blocks`, errors);
  const blocksView = readBooleanField(
    raw["blocksView"],
    `${path}.blocksView`,
    errors,
  );
  const walkable = readBooleanField(
    raw["walkable"],
    `${path}.walkable`,
    errors,
  );
  const routesLeadThrough = readBooleanField(
    raw["routesLeadThrough"],
    `${path}.routesLeadThrough`,
    errors,
  );
  if (
    blocks === undefined ||
    blocksView === undefined ||
    walkable === undefined ||
    routesLeadThrough === undefined
  ) {
    return undefined;
  }
  return { blocks, blocksView, walkable, routesLeadThrough };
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
  const rotation = readFiniteField(
    value["rotation"],
    `${path}.rotation`,
    errors,
  );
  const model = readNullableNonEmptyField(
    value["model"],
    `${path}.model`,
    errors,
  );
  const shapes = readShapes(value["shapes"], `${path}.shapes`, errors);
  const flags = readPartFlags(value, path, errors);
  const floorType = readNullableNonEmptyField(
    value["floorType"],
    `${path}.floorType`,
    errors,
  );
  const light = readPartLight(value["light"], `${path}.light`, errors);

  if (
    !position ||
    rotation === undefined ||
    model === undefined ||
    !flags ||
    floorType === undefined
  ) {
    return undefined;
  }
  return {
    position,
    rotation,
    model,
    shapes,
    ...flags,
    floorType,
    light,
  };
}

function readChoiceDeclaration(
  raw: JsonObject,
  path: string,
  errors: string[],
): PropertyDeclaration | undefined {
  const options = raw["options"];
  const def = raw["default"];
  if (!isStringArray(options) || options.length === 0) {
    errors.push(`${path}.options: must be a non-empty array of strings`);
    return undefined;
  }
  if (typeof def !== "string" || !options.includes(def)) {
    errors.push(`${path}.default: must be one of the declared options`);
    return undefined;
  }
  return { type: "choice", options, default: def };
}

function readNullableStringProperty(
  type: "asset" | "reference",
  def: unknown,
  path: string,
  errors: string[],
): PropertyDeclaration | undefined {
  if (def !== null && typeof def !== "string") {
    errors.push(`${path}.default: must be a string or null`);
    return undefined;
  }
  return { type, default: def };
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
  if (type === "number") {
    const num = readFiniteField(def, `${path}.default`, errors);
    return num === undefined ? undefined : { type, default: num };
  }
  if (type === "text" || type === "color") {
    const text = readStringField(def, `${path}.default`, errors);
    return text === undefined ? undefined : { type, default: text };
  }
  if (type === "yes/no") {
    const bool = readBooleanField(def, `${path}.default`, errors);
    return bool === undefined ? undefined : { type, default: bool };
  }
  if (type === "choice") return readChoiceDeclaration(value, path, errors);
  if (type === "asset" || type === "reference") {
    return readNullableStringProperty(type, def, path, errors);
  }
  if (type === "references") {
    if (!isStringArray(def)) {
      errors.push(`${path}.default: must be an array of strings`);
      return undefined;
    }
    return { type, default: def };
  }
  errors.push(`${path}.type: unknown property type`);
  return undefined;
}

export function matchesPropertyType(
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

function readAction(
  raw: unknown,
  path: string,
  errors: string[],
): ActionDeclaration | undefined {
  if (!isPlainObject(raw)) {
    errors.push(`${path}: must be an object`);
    return undefined;
  }
  const label = readStringField(raw["label"], `${path}.label`, errors);
  const player = readBooleanField(raw["player"], `${path}.player`, errors);
  const available = readBooleanField(
    raw["available"],
    `${path}.available`,
    errors,
  );
  const values = readPropertyDeclarations(
    raw["values"],
    `${path}.values`,
    errors,
  );
  if (label === undefined || player === undefined || available === undefined) {
    return undefined;
  }
  return { label, player, available, values };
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
    const action = readAction(raw, `${path}.${key}`, errors);
    if (action) actions[key] = action;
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

function readPartsMap(
  rawParts: unknown,
  path: string,
  errors: string[],
): Record<string, PartDefinition> {
  if (!isPlainObject(rawParts)) {
    errors.push(`${path}: must be an object`);
    return {};
  }
  const parts: Record<string, PartDefinition> = {};
  for (const [partName, rawPart] of Object.entries(rawParts)) {
    const part = readPart(rawPart, `${path}.${partName}`, errors);
    if (part) parts[partName] = part;
  }
  return parts;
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
  const name = readNonEmptyField(value["name"], `${path}.name`, errors);
  const origin = readDefinitionOrigin(
    value["origin"],
    `${path}.origin`,
    errors,
  );
  const parts = readPartsMap(value["parts"], `${path}.parts`, errors);
  const builtIn = value["builtIn"];
  if (!isPlainObject(builtIn))
    errors.push(`${path}.builtIn: must be an object`);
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
  if (!name || !isPlainObject(builtIn) || !isStringArray(code)) {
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

export function readDefinitions(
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
