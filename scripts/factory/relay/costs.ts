// Reads from an answer of the Gemini API what it cost.
import { isObject, type JsonObject } from "../json-files.ts";
import { priceOf } from "./prices.ts";

function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/** The answers in a body: one, a list, or a stream of events with one each. */
function readAnswers(body: string): unknown[] {
  const whole = parse(body);
  if (whole !== undefined) return Array.isArray(whole) ? whole : [whole];
  return body
    .split(/\r\n|\r|\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => parse(line.slice("data:".length)));
}

/** NaN if it is there, but not a number of tokens. */
function tokens(usage: JsonObject, name: string): number {
  const value = usage[name] ?? 0;
  return typeof value === "number" && value >= 0 ? value : Number.NaN;
}

/** The costs of a complete answer in US dollars, or nothing if it does not say what it used. */
export function costsOf(model: string, body: string): number | undefined {
  // Each usage in a stream includes those before it.
  const usage = readAnswers(body)
    .filter(isObject)
    .map((answer) => answer["usageMetadata"])
    .findLast(isObject);
  const price = priceOf(model);
  if (!price || !usage || !("promptTokenCount" in usage)) return undefined;

  const cached = tokens(usage, "cachedContentTokenCount");
  const input =
    // Includes the cached part.
    tokens(usage, "promptTokenCount") -
    cached +
    tokens(usage, "toolUsePromptTokenCount");
  const output =
    tokens(usage, "candidatesTokenCount") + tokens(usage, "thoughtsTokenCount");
  const costs =
    (input * price.input + cached * price.cachedInput + output * price.output) /
    1_000_000;
  return costs >= 0 ? costs : undefined;
}
