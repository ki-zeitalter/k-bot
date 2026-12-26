// Removes what a run cost from a transcript with one JSON event per line, the output of real agents.
import type { ParseEvent } from "./event-lines.ts";

const REMOVED = "[removed]";

/** With public prices, the number of tokens is as good as an amount. */
const COST_FIELD = /cost|usage|tokens$|token_?count/i;

/** A number with separators, of four digits or more, or like `12.5k`. Smaller ones cost next to nothing. */
const MANY = String.raw`(?:\d{1,3}(?:[,.]\d{3})+|\d+(?:\.\d+)?\s?(?:k|m|thousand|million)|\d{4,})\b`;

const KIND =
  "(?:input|output|prompt|cached?|thinking|thought|reasoning|completion|candidates?|total|more)";

/**
 * Amounts and token counts in text. They can be anywhere: Claude Code tells the model its budget, an
 * error of the Gemini API names the size of the input, and any agent can print its own transcript,
 * where a cost field has a number; the name of the field stays. Amounts without decimals are removed
 * only if they look like a budget: `$1` is also common in code.
 */
const COSTS_IN_TEXT: [pattern: RegExp, replacement: string][] = [
  [/<usage>.*?<\/usage>/gs, REMOVED],
  [
    /((?:cost|usage|tokens|token_?count)\w*[\\"'`]*\s*[:=]\s*[\\"'`]*)\$?\d+(?:[.,]\d+)*(?:e[+-]?\d+)?/gi,
    `$1${REMOVED}`,
  ],
  // `12,345 tokens`, `12345 input tokens`
  [
    new RegExp(
      String.raw`(?<![\w.,])${MANY}(?=\s+(?:${KIND}\s+){0,2}tokens\b)`,
      "gi",
    ),
    REMOVED,
  ],
  // `token count (12345)`, `tokens used: 12345`
  [
    new RegExp(
      String.raw`(\b(?:token (?:count|usage)|tokens (?:used|allowed))(?: (?:is|was|of))?:?\s*\(?)${MANY}`,
      "gi",
    ),
    `$1${REMOVED}`,
  ],
  [/\$\s?\d[\d,]*\.\d+/g, REMOVED],
  [
    /\$\s?\d[\d,]*(?=\s*(?:\/\s*\$|USD\b|dollars?\b|remaining\b|left\b))/gi,
    REMOVED,
  ],
  [/\b\d[\d,.]*(?=\s?(?:USD|dollars?)\b)/gi, REMOVED],
];

function cleanText(text: string): string {
  return COSTS_IN_TEXT.reduce(
    (cleaned, [pattern, replacement]) =>
      cleaned.replaceAll(pattern, replacement),
    text,
  );
}

function cleanValue(key: string, value: unknown): unknown {
  if (COST_FIELD.test(key) && value !== null) return REMOVED;
  return typeof value === "string" ? cleanText(value) : value;
}

/**
 * Between the events is what the agent's program wrote to its error output. An incomplete event is
 * dropped, because it could end in the middle of an amount.
 */
export function removeCostsFromEvents(
  transcript: string,
  parseEvent: ParseEvent<object>,
): string {
  let events = 0;
  let dropped = 0;
  const lines = transcript.split("\n").map((line) => {
    if (!line.startsWith("{")) return cleanText(line);
    const event = parseEvent(line, cleanValue);
    if (event) events++;
    else dropped++;
    return event ? JSON.stringify(event) : "[incomplete line removed]";
  });
  if (events === 0 && dropped > 0)
    throw new Error("The transcript has an unknown format.");
  return lines.join("\n");
}
