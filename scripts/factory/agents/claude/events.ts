import { eventParser } from "../event-lines.ts";

/** One line of `claude --output-format stream-json`. */
export type ClaudeEvent = { type: string; [field: string]: unknown };

function isEvent(value: unknown): value is ClaudeEvent {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string"
  );
}

export const parseEvent = eventParser(isEvent);
