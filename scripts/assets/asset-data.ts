// What `asset.json` says about an asset: where it came from and under which licence.
// docs/assets.md explains the fields.
import { isObject, type JsonObject } from "../factory/json-files.ts";
import { asksForCredit } from "./licences.ts";

export type Step = {
  generator: string;
  model: string;
  date: string;
  prompt: string;
  settings: JsonObject;
};

export type AssetData = {
  title: string;
  kind: (typeof KINDS)[number];
  origin: (typeof ORIGINS)[number];
  author: string;
  licence: string;
  creditLine?: string;
  source?: string;
  changes?: string;
  steps?: Step[];
};

const KINDS = ["model", "texture", "image", "sound", "music"] as const;
const ORIGINS = ["generated", "handmade", "third-party"] as const;

/** `expected` completes the sentence "… must be". */
type Rule = { accepts: (value: unknown) => boolean; expected: string };

const text: Rule = {
  accepts: (value) => typeof value === "string" && value.trim() !== "",
  expected: "a text that is not empty",
};
const oneOf = (values: readonly string[]): Rule => ({
  accepts: (value) => typeof value === "string" && values.includes(value),
  expected: `one of: ${values.join(", ")}`,
});
const link: Rule = {
  accepts: (value) =>
    typeof value === "string" &&
    /^https?:\/\//.test(value) &&
    URL.canParse(value),
  expected: "a link",
};

const ASSET_RULES: Record<keyof AssetData, Rule> = {
  title: text,
  kind: oneOf(KINDS),
  origin: oneOf(ORIGINS),
  author: text,
  licence: text,
  creditLine: text,
  source: link,
  changes: text,
  steps: {
    accepts: (value) => Array.isArray(value) && value.length > 0,
    expected: "a list with at least one step",
  },
};

const STEP_RULES: Record<keyof Step, Rule> = {
  generator: text,
  model: text,
  date: {
    accepts: (value) =>
      typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value),
    expected: "a date such as 2026-12-31",
  },
  // Some steps have none, such as rigging.
  prompt: {
    accepts: (value) => typeof value === "string",
    expected: "a text, empty if the generator takes no prompt",
  },
  settings: { accepts: isObject, expected: "an object" },
};

/** Unknown fields are problems too: a misspelled one would be overlooked, a price published. */
function findFieldProblems(
  data: JsonObject,
  rules: Record<string, Rule>,
  required: readonly string[],
): string[] {
  const missing = required
    .filter((field) => data[field] === undefined)
    .map((field) => `"${field}" is missing`);
  const wrong = Object.entries(data).flatMap(([field, value]) => {
    if (!Object.hasOwn(rules, field))
      return [`"${field}" is not a known field`];
    const rule = rules[field];
    return !rule || rule.accepts(value)
      ? []
      : [`"${field}" must be ${rule.expected}`];
  });
  return [...missing, ...wrong];
}

function findStepProblems(steps: unknown): string[] {
  if (!Array.isArray(steps)) return [];
  return steps.flatMap((step: unknown, index) => {
    const problems = isObject(step)
      ? findFieldProblems(step, STEP_RULES, Object.keys(STEP_RULES))
      : ["not an object"];
    return problems.map((problem) => `step ${index + 1}: ${problem}`);
  });
}

export const isStepList = (value: unknown): value is Step[] =>
  Array.isArray(value) && findStepProblems(value).length === 0;

export const MESHY_CREDIT = "Model created with Meshy – CC BY 4.0";

export function usesMeshy(steps: unknown): boolean {
  return (
    Array.isArray(steps) &&
    steps.some(
      (step: unknown) =>
        isObject(step) &&
        [step["generator"], step["model"]].some((name) =>
          /meshy/i.test(String(name)),
        ),
    )
  );
}

function findCreditProblems(data: JsonObject): string[] {
  const { origin, licence, creditLine, steps } = data;
  if (usesMeshy(steps) && !String(creditLine).includes(MESHY_CREDIT))
    return [
      creditLine === undefined
        ? `"creditLine" is missing, for Meshy: ${MESHY_CREDIT}`
        : `"creditLine" must contain "${MESHY_CREDIT}"`,
    ];
  const needed = origin === "third-party" && asksForCredit(String(licence));
  return needed && creditLine === undefined ? ['"creditLine" is missing'] : [];
}

/** They expire, and the file is public. */
const FAL_LINK = /https?:\/\/([\w-]+\.)*fal\.(ai|media|run)\b/i;

function findProblems(data: JsonObject): string[] {
  const { origin } = data;
  const required = ["title", "kind", "origin", "author", "licence"];
  if (origin === "generated") required.push("steps");
  if (origin === "third-party") required.push("source");

  const problems = findFieldProblems(data, ASSET_RULES, required);
  if (origin !== "generated" && data["steps"] !== undefined)
    problems.push(`"steps" is only for generated assets`);
  if (origin !== "third-party" && data["source"] !== undefined)
    problems.push(`"source" is only for third-party assets`);
  if (FAL_LINK.test(JSON.stringify(data["steps"])))
    problems.push(`"steps" must not contain fal.ai links`);
  return [
    ...problems,
    ...findCreditProblems(data),
    ...findStepProblems(data["steps"]),
  ];
}

const isAssetData = (data: JsonObject): data is AssetData =>
  findProblems(data).length === 0;

/** Reads the content of an `asset.json`. Without problems, there is `data`. */
export function parseAssetData(
  content: string,
): { data: AssetData } | { problems: string[] } {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return { problems: ["asset.json is not valid JSON"] };
  }
  if (!isObject(json)) return { problems: ["asset.json is not a JSON object"] };
  return isAssetData(json) ? { data: json } : { problems: findProblems(json) };
}
