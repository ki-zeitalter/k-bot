// The result file of an Architecture Scan.
import {
  asJsonSchema,
  assertMatches,
  object,
  parseJson,
  text,
  texts,
  type ValueOf,
} from "../result-format.ts";

const atLeastOne = { ...texts, minItems: 1 } as const;
/** One line, and within GitHub's limit of 256 characters. */
const title = { type: "string", pattern: "^\\S[^\\r\\n]{0,199}$" } as const;

const finding = object({
  title,
  files: atLeastOne,
  problem: text,
  solution: text,
  benefits: text,
  before: text,
  after: text,
  acceptanceCriteria: atLeastOne,
  /** How to test it. */
  tests: text,
  strength: { enum: ["Strong", "Worth exploring", "Speculative"] },
  /** Why the factory cannot build it; empty if it can. */
  interactiveOnly: texts,
  /** What remains if the finding is only a first step; empty if it is complete. */
  laterSteps: texts,
});

const schema = object({
  /** The best first. */
  findings: { type: "array", items: finding },
  /** What the agent considered and does not propose. */
  leftOut: { type: "array", items: object({ title, reason: text }) },
});

export type Finding = ValueOf<typeof finding>;
export type ScanResult = ValueOf<typeof schema>;

/** The format as JSON Schema, for the agent. */
export const scanResultSchema = asJsonSchema(schema);

/** Checks the content of a result file. Throws an error that says what is wrong with it. */
export function parseScanResult(content: string): ScanResult {
  const value = parseJson(content);
  assertMatches(value, schema);
  return value;
}
