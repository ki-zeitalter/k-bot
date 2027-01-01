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

function readOptionalInstanceFields(
  raw: JsonObject,
  definition: ObjectDefinition,
  path: string,
  errors: string[],
): OptionalInstanceFields | undefined {
  const rawName = raw["name"];
  const rawTags = raw["tags"];
  const rawRotation = raw["rotation"];
  const rawVisible = raw["visible"];
  const rawBuiltIn = raw["builtIn"];

  let valid = true;
  if (rawName !== undefined && typeof rawName !== "string") {
    errors.push(`${path}.name: must be a string`);
    valid = false;
  }
  if (rawTags !== undefined && !isStringArray(rawTags)) {
    errors.push(`${path}.tags: must be an array of strings`);
    valid = false;
  }
  if (rawRotation !== undefined && !isFiniteNumber(rawRotation)) {
    errors.push(`${path}.rotation: must be a finite number`);
    valid = false;
  }
  if (rawVisible !== undefined && typeof rawVisible !== "boolean") {
    errors.push(`${path}.visible: must be a boolean`);
    valid = false;
  }
  if (rawBuiltIn !== undefined && !isPlainObject(rawBuiltIn)) {
    errors.push(`${path}.builtIn: must be an object`);
    valid = false;
  }
  if (!valid) return undefined;

  return {
    name: typeof rawName === "string" ? rawName : definition.name,
    tags: isStringArray(rawTags) ? [...rawTags] : [],
    rotation: isFiniteNumber(rawRotation) ? rawRotation : 0,
    visible: typeof rawVisible === "boolean" ? rawVisible : true,
    builtIn: {
      ...definition.builtIn,
      ...(isPlainObject(rawBuiltIn) ? rawBuiltIn : undefined),
    },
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
    const instance = readSingleObject(
      value[i],
      `objects[${i}]`,
      definitions,
      seenIds,
      errors,
      warnings,
    );
    if (!instance) continue;
    if (instance.definition === ANDROID_DEFINITION_ID) androidCount += 1;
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
