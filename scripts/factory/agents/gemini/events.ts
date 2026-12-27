import { isObject, type JsonObject } from "../../json-files.ts";
import { eventParser } from "../event-lines.ts";

/** One line of `agy --output-format stream-json`. What it says is in the field named like the event. */
export type GeminiEvent = JsonObject & { event: string };

function isEvent(value: unknown): value is GeminiEvent {
  return isObject(value) && typeof value["event"] === "string";
}

export const parseEvent = eventParser(isEvent);
