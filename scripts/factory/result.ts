// The result file: what an agent reports about its work. The schema is the only definition of the
// format; the types below repeat it for the compiler.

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

export type CommonResult = {
  summary: string;
  /** Test seams: those the spec agreed on, and those the agent added with its reason. */
  seams: { agreed: string[]; added: { seam: string; reason: string }[] };
  assumptions: string[];
  /** Findings of the agent's own review that it did not fix. */
  openFindings: string[];
  reviewedBySubAgents: boolean;
  /** Suggestions for the glossary and ADRs. */
  notes: string[];
};

export type DoneResult = CommonResult & {
  outcome: "done";
  pullRequest: { title: string; description: string };
};

export type GaveUpResult = CommonResult & {
  outcome: "gave up";
  reason: string;
  completed: string[];
  missing: string[];
  /** Empty unless the work was too big. */
  suggestedSplit: string[];
};

export type Result = DoneResult | GaveUpResult;

const text: Schema = { type: "string", pattern: "\\S" };
const texts: Schema = { type: "array", items: text };

function object(properties: Record<string, Schema>): Schema {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const common = {
  summary: text,
  seams: object({
    agreed: texts,
    added: { type: "array", items: object({ seam: text, reason: text }) },
  }),
  assumptions: texts,
  openFindings: texts,
  reviewedBySubAgents: { type: "boolean" },
  notes: texts,
} satisfies Record<string, Schema>;

const schemas: Record<Result["outcome"], Schema> = {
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
    suggestedSplit: texts,
  }),
};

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
  const outcome = isRecord(value) ? value["outcome"] : undefined;
  if (outcome !== "done" && outcome !== "gave up")
    throw new Error('The result file\'s outcome is not "done" or "gave up".');
  const problem = findProblem(value, schemas[outcome], "result");
  if (problem) throw new Error(`The result file is invalid: ${problem}.`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
      if (!isRecord(value)) return `${path} is no object`;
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
