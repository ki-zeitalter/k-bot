import type { RemoveCosts } from "../../transcript.ts";
import { parseEvent } from "./events.ts";

const REMOVED = "[removed]";

/** With public prices, the number of tokens is as good as an amount. */
const COST_FIELD = /cost|usage|tokens$/i;

/**
 * Amounts in text. Claude Code tells the model its budget, so they can be anywhere. Without
 * decimals, only those that look like a budget: `$1` is also common in code. A cost field with a
 * number is there if Claude printed its own transcript; the name of the field stays.
 */
const COSTS_IN_TEXT: [pattern: RegExp, replacement: string][] = [
  [/<usage>.*?<\/usage>/gs, REMOVED],
  [
    /((?:cost|usage|tokens)\w*[\\"'`]*\s*[:=]\s*[\\"'`]*)\$?\d+(?:[.,]\d+)*(?:e[+-]?\d+)?/gi,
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
