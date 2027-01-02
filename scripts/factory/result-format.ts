// What the formats of all result files are made of. An agent reports about its work in such a file. The
// schemas are the only definition of a format; the types follow from them.
import { isObject } from "./json-files.ts";

export type Schema =
  | { type: "string"; pattern: string }
  | { type: "boolean" }
  | { const: string }
  | { enum: readonly string[] }
  | { type: "array"; items: Schema; minItems?: number }
  | {
      type: "object";
      properties: Record<string, Schema>;
      required: string[];
      additionalProperties: false;
    };

/** What a value that matches a schema looks like. */
export type ValueOf<S> = S extends { const: infer Value }
  ? Value
  : S extends { enum: readonly (infer Value)[] }
    ? Value
    : S extends { type: "string" }
      ? string
      : S extends { type: "boolean" }
        ? boolean
        : S extends { type: "array"; items: infer Item }
          ? ValueOf<Item>[]
          : S extends { type: "object"; properties: infer Properties }
            ? { [Name in keyof Properties]: ValueOf<Properties[Name]> }
            : never;

/** Text that is not blank. */
export const text = { type: "string", pattern: "\\S" } as const;
/** One line, and within GitHub's limit of 256 characters. */
export const title = {
  type: "string",
  pattern: "^\\S[^\\r\\n]{0,199}$",
} as const;
export const texts = { type: "array", items: text } as const;

/** An object that has all of these fields and no others. */
export function object<const Properties extends Record<string, Schema>>(
  properties: Properties,
) {
  return {
    type: "object" as const,
    properties,
    required: Object.keys(properties),
    additionalProperties: false as const,
  };
}

/** The format as JSON Schema, for the agent. */
export const asJsonSchema = (schema: object) => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  ...schema,
});

export function parseJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    throw new Error("The result file is not valid JSON.");
  }
}

/** Throws an error that says what is wrong with the content of a result file. */
export function assertMatches<S extends Schema>(
  value: unknown,
  schema: S,
): asserts value is ValueOf<S> {
  const problem = findProblem(value, schema, "result");
  if (problem) throw new Error(`The result file is invalid: ${problem}.`);
}

/** Returns the first thing that is wrong with a value. `path` names it. */
function findProblem(
  value: unknown,
  schema: Schema,
  path: string,
): string | undefined {
  if ("const" in schema)
    return value === schema.const ? undefined : `${path} is wrong`;

  if ("enum" in schema)
    return typeof value === "string" && schema.enum.includes(value)
      ? undefined
      : `${path} is none of ${schema.enum.join(", ")}`;

  switch (schema.type) {
    case "boolean":
      return typeof value === "boolean" ? undefined : `${path} is no boolean`;
    case "string":
      if (typeof value !== "string") return `${path} is no string`;
      return new RegExp(schema.pattern, "u").test(value)
        ? undefined
        : `${path} does not match ${schema.pattern}`;
    case "array":
      if (!Array.isArray(value)) return `${path} is no array`;
      if (value.length < (schema.minItems ?? 0))
        return `${path} has too few entries`;
      return value
        .map((item, i) => findProblem(item, schema.items, `${path}[${i}]`))
        .find((problem) => problem !== undefined);
    case "object": {
      if (!isObject(value)) return `${path} is no object`;
      if (
        Object.keys(value).some((key) => !Object.hasOwn(schema.properties, key))
      )
        return `${path} has an unknown field`;
      for (const [key, property] of Object.entries(schema.properties)) {
        if (!Object.hasOwn(value, key)) return `${path}.${key} is missing`;
        const problem = findProblem(value[key], property, `${path}.${key}`);
        if (problem) return problem;
      }
    }
  }
  return undefined;
}
