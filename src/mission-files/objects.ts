import {
  ANDROID_DEFINITION,
  ANDROID_DEFINITION_ID,
  type LogEntry,
  type ObjectDefinition,
  type ObjectInstance,
  type PropertyValue,
} from "../simulation/index.ts";
import { matchesPropertyType } from "./definitions.ts";
import {
  isFiniteNumber,
  isPlainObject,
  isStringArray,
  readNonEmptyField,
  readPosition,
  type JsonObject,
} from "./primitives.ts";

interface OptionalInstanceFields {
  readonly name: string;
  readonly tags: readonly string[];
  readonly rotation: number;
  readonly visible: boolean;
  readonly builtIn: Readonly<Record<string, unknown>>;
}

function readOptional<T>(
  value: unknown,
  fallback: T,
  check: (value: unknown) => value is T,
  path: string,
  expected: string,
  errors: string[],
): { ok: true; value: T } | { ok: false } {
  if (value === undefined) return { ok: true, value: fallback };
  if (check(value)) return { ok: true, value };
  errors.push(`${path}: must be ${expected}`);
  return { ok: false };
}

const isString = (value: unknown): value is string => typeof value === "string";
const isBoolean = (value: unknown): value is boolean =>
  typeof value === "boolean";

function readOptionalInstanceFields(
  raw: JsonObject,
  definition: ObjectDefinition,
  path: string,
  errors: string[],
): OptionalInstanceFields | undefined {
  const name = readOptional(
    raw["name"],
    definition.name,
    isString,
    `${path}.name`,
    "a string",
    errors,
  );
  const tags = readOptional(
    raw["tags"],
    [],
    isStringArray,
    `${path}.tags`,
    "an array of strings",
    errors,
  );
  const rotation = readOptional(
    raw["rotation"],
    0,
    isFiniteNumber,
    `${path}.rotation`,
    "a finite number",
    errors,
  );
  const visible = readOptional(
    raw["visible"],
    true,
    isBoolean,
    `${path}.visible`,
    "a boolean",
    errors,
  );
  const builtIn = readOptional(
    raw["builtIn"],
    {},
    isPlainObject,
    `${path}.builtIn`,
    "an object",
    errors,
  );
  if (!name.ok || !tags.ok || !rotation.ok || !visible.ok || !builtIn.ok) {
    return undefined;
  }
  return {
    name: name.value,
    tags: [...tags.value],
    rotation: rotation.value,
    visible: visible.value,
    builtIn: { ...definition.builtIn, ...builtIn.value },
  };
}

function resolveInstanceProperties(
  rawProperties: unknown,
  id: string,
  defId: string,
  definition: ObjectDefinition,
  path: string,
  errors: string[],
  warnings: LogEntry[],
): Record<string, PropertyValue> | undefined {
  if (rawProperties !== undefined && !isPlainObject(rawProperties)) {
    errors.push(`${path}.properties: must be an object`);
    return undefined;
  }
  const resolved: Record<string, PropertyValue> = {};
  for (const [propName, decl] of Object.entries(definition.properties)) {
    resolved[propName] = Array.isArray(decl.default)
      ? [...decl.default]
      : decl.default;
  }
  if (!rawProperties) return resolved;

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
    resolved[propName] = Array.isArray(propValue) ? [...propValue] : propValue;
  }
  return resolved;
}

function resolveInstanceAvailable(
  rawAvailable: unknown,
  definition: ObjectDefinition,
  path: string,
  errors: string[],
): Record<string, boolean> | undefined {
  if (
    rawAvailable !== undefined &&
    (!isPlainObject(rawAvailable) ||
      Object.values(rawAvailable).some((entry) => typeof entry !== "boolean"))
  ) {
    errors.push(`${path}.available: must be an object of booleans`);
    return undefined;
  }
  const resolved: Record<string, boolean> = {};
  for (const [actionName, decl] of Object.entries(definition.actions)) {
    resolved[actionName] = decl.available;
  }
  if (!rawAvailable) return resolved;

  for (const [actionName, enabled] of Object.entries(rawAvailable)) {
    if (typeof enabled === "boolean") resolved[actionName] = enabled;
  }
  return resolved;
}

function readSingleObject(
  raw: unknown,
  path: string,
  definitions: Readonly<Record<string, ObjectDefinition>>,
  seenIds: Set<string>,
  errors: string[],
  warnings: LogEntry[],
): ObjectInstance | undefined {
  if (!isPlainObject(raw)) {
    errors.push(`${path}: must be an object`);
    return undefined;
  }
  const id = readNonEmptyField(raw["id"], `${path}.id`, errors);
  if (!id) return undefined;
  if (seenIds.has(id)) {
    errors.push(`${path}.id: duplicate object id "${id}"`);
    return undefined;
  }
  seenIds.add(id);

  const defId = readNonEmptyField(
    raw["definition"],
    `${path}.definition`,
    errors,
  );
  if (!defId) return undefined;
  const definition =
    defId === ANDROID_DEFINITION_ID ? ANDROID_DEFINITION : definitions[defId];
  if (!definition) {
    errors.push(`${path}.definition: unknown definition "${defId}"`);
    return undefined;
  }

  const position = readPosition(raw["position"], `${path}.position`, errors);
  const optional = readOptionalInstanceFields(raw, definition, path, errors);
  const properties = resolveInstanceProperties(
    raw["properties"],
    id,
    defId,
    definition,
    path,
    errors,
    warnings,
  );
  const available = resolveInstanceAvailable(
    raw["available"],
    definition,
    path,
    errors,
  );
  if (!position || !optional || !properties || !available) return undefined;

  return {
    id,
    definition: defId,
    ...optional,
    position,
    properties,
    available,
  };
}

function checkInstanceReferences(
  instance: ObjectInstance,
  definition: ObjectDefinition,
  seenIds: ReadonlySet<string>,
  warnings: LogEntry[],
): void {
  for (const [propName, decl] of Object.entries(definition.properties)) {
    const propValue = instance.properties[propName];
    const targets =
      decl.type === "reference" && typeof propValue === "string"
        ? [propValue]
        : decl.type === "references" && Array.isArray(propValue)
          ? propValue
          : [];
    for (const target of targets) {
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

export function readObjects(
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
    const rawEntry = value[i];
    if (
      isPlainObject(rawEntry) &&
      rawEntry["definition"] === ANDROID_DEFINITION_ID
    ) {
      androidCount += 1;
    }
    const instance = readSingleObject(
      rawEntry,
      `objects[${i}]`,
      definitions,
      seenIds,
      errors,
      warnings,
    );
    if (!instance) continue;
    instances.push(instance);
  }

  if (androidCount !== 1) {
    errors.push(
      `objects: Mission must have exactly one "${ANDROID_DEFINITION_ID}" instance, found ${androidCount}`,
    );
  }

  for (const instance of instances) {
    const definition =
      instance.definition === ANDROID_DEFINITION_ID
        ? ANDROID_DEFINITION
        : definitions[instance.definition];
    if (definition) {
      checkInstanceReferences(instance, definition, seenIds, warnings);
    }
  }

  return instances;
}
