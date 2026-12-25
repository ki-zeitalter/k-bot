import type { RemoveCosts } from "../../transcript.ts";
import { parseEvent } from "./events.ts";

const REMOVED = "[removed]";

/** With public prices, the number of tokens is as good as an amount. */
const COST_FIELD = /cost|usage|tokens$/i;

/**
 * Amounts in text. Claude Code tells the model its budget, so they can be anywhere. Without
 * decimals, only those that look like a budget: `$1` is also common in code.
 */
const COSTS_IN_TEXT = [
  /<usage>.*?<\/usage>/gs,
  /\$\s?\d[\d,]*\.\d+/g,
  /\$\s?\d[\d,]*(?=\s*(?:\/\s*\$|USD\b|dollars?\b|remaining\b|left\b))/gi,
  /\b\d[\d,.]*(?=\s?(?:USD|dollars?)\b)/gi,
];

function cleanText(text: string): string {
  return COSTS_IN_TEXT.reduce(
    (cleaned, pattern) => cleaned.replaceAll(pattern, REMOVED),
    text,
  );
}

function cleanValue(key: string, value: unknown): unknown {
  if (typeof value === "string") return cleanText(value);
  return COST_FIELD.test(key) && value !== null ? REMOVED : value;
}

/**
 * The transcript has one JSON event per line, and between them what Claude Code wrote to its error
 * output. An incomplete event is dropped, because it could end in the middle of an amount.
 */
export const removeCosts: RemoveCosts = (transcript) => {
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
};
