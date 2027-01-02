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

/** The number of a finding, as in a text on GitHub. */
const FINDING_NUMBER = "#[1-9]\\d{0,8}";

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
  /** The finding that was done and has come back; otherwise empty. */
  oldFinding: { type: "string", pattern: `^(${FINDING_NUMBER})?$` },
  /** Why the factory cannot build it; empty if it can. */
  interactiveOnly: texts,
  /** What remains if the finding is only a first step; empty if it is complete. */
  laterSteps: texts,
});

/** So many rejections have to share a reason before an ADR is worth it. */
export const MIN_REJECTED = 3;

/** An ADR that the code owner could write, because several rejections share a reason. */
const adrSuggestion = object({
  title,
  reason: text,
  rejected: {
    type: "array",
    items: { type: "string", pattern: `^${FINDING_NUMBER}$` },
    minItems: MIN_REJECTED,
  },
});

const schema = object({
  /** The best first. */
  findings: { type: "array", items: finding },
  /** What the agent considered and does not propose. */
  leftOut: { type: "array", items: object({ title, reason: text }) },
  adrSuggestions: { type: "array", items: adrSuggestion },
});

export type Finding = ValueOf<typeof finding>;
export type AdrSuggestion = ValueOf<typeof adrSuggestion>;
export type ScanResult = ValueOf<typeof schema>;

/** The format as JSON Schema, for the agent. */
export const scanResultSchema = asJsonSchema(schema);

/** Checks the content of a result file. Throws an error that says what is wrong with it. */
export function parseScanResult(content: string): ScanResult {
  const value = parseJson(content);
  assertMatches(value, schema);
  return value;
}
