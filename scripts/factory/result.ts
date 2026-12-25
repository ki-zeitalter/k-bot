// The result file: what an agent reports about its work. The schemas are the only definition of the
// format; the types follow from them.
import { isObject } from "./json-files.ts";

type Schema =
  | { type: "string"; pattern: string }
  | { type: "boolean" }
  | { const: string }
  | { type: "array"; items: Schema }
  | {
      type: "object";
      properties: Record<string, Schema>;
      required: string[];
      additionalProperties: false;
    };

/** What a value that matches a schema looks like. */
type ValueOf<S> = S extends { const: infer Value }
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

const text = { type: "string", pattern: "\\S" } as const;
const texts = { type: "array", items: text } as const;

function object<const Properties extends Record<string, Schema>>(
  properties: Properties,
) {
  return {
    type: "object" as const,
    properties,
    required: Object.keys(properties),
    additionalProperties: false as const,
  };
}

const common = {
  summary: text,
  /** Test seams: those the spec agreed on, and those the agent added with its reason. */
  seams: object({
    agreed: texts,
    added: { type: "array", items: object({ seam: text, reason: text }) },
  }),
  assumptions: texts,
  /** Findings of the agent's own review that it did not fix. */
  openFindings: texts,
  reviewedBySubAgents: { type: "boolean" },
  /** Suggestions for the glossary and ADRs. */
  notes: texts,
} as const;

const schemas = {
  done: object({
    outcome: { const: "done" },
    ...common,
    pullRequest: object({
      // One line, and within GitHub's limit of 256 characters.
      title: { type: "string", pattern: "^\\S[^\\r\\n]{0,199}$" },
      description: text,
    }),
  }),
  "gave up": object({
    outcome: { const: "gave up" },
    ...common,
    reason: text,
    completed: texts,
    missing: texts,
    /** Empty unless the work was too big. */
    suggestedSplit: texts,
  }),
};

export type DoneResult = ValueOf<(typeof schemas)["done"]>;
export type GaveUpResult = ValueOf<(typeof schemas)["gave up"]>;
export type Result = DoneResult | GaveUpResult;
/** What every result has, whatever its outcome. */
export type CommonResult = Pick<Result, keyof typeof common>;

/** The format as JSON Schema, for the agent. */
export const resultSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  oneOf: Object.values(schemas),
};

/** Checks the content of a result file. Throws an error that says what is wrong with it. */
export function parseResult(content: string): Result {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    throw new Error("The result file is not valid JSON.");
  }
  assertResult(value);
  return value;
}

function assertResult(value: unknown): asserts value is Result {
  const outcome = isObject(value) ? value["outcome"] : undefined;
  if (outcome !== "done" && outcome !== "gave up")
    throw new Error('The result file\'s outcome is not "done" or "gave up".');
  const problem = findProblem(value, schemas[outcome], "result");
  if (problem) throw new Error(`The result file is invalid: ${problem}.`);
}

function findProblem(
  value: unknown,
  schema: Schema,
  path: string,
): string | undefined {
  if ("const" in schema)
    return value === schema.const ? undefined : `${path} is wrong`;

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
