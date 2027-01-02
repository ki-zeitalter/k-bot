// The result file of a run that builds a ticket.
import { isObject } from "./json-files.ts";
import {
  asJsonSchema,
  assertMatches,
  object,
  parseJson,
  text,
  texts,
  type ValueOf,
} from "./result-format.ts";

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
export const resultSchema = asJsonSchema({ oneOf: Object.values(schemas) });

/** Checks the content of a result file. Throws an error that says what is wrong with it. */
export function parseResult(content: string): Result {
  const value = parseJson(content);
  const outcome = isObject(value) ? value["outcome"] : undefined;
  if (outcome !== "done" && outcome !== "gave up")
    throw new Error('The result file\'s outcome is not "done" or "gave up".');
  assertMatches(value, schemas[outcome]);
  return value;
}
