import { isObject, type JsonObject } from "../../json-files.ts";
import type { CountSubAgents, RemoveCosts } from "../../transcript.ts";
import { removeCostsFromEvents } from "../event-costs.ts";
import { parseEvent } from "./events.ts";

export const removeCosts: RemoveCosts = (transcript) =>
  removeCostsFromEvents(transcript, parseEvent);

/** The parts of a message, such as texts, tool calls and their results. */
function partsOf(line: string): JsonObject[] {
  const message = parseEvent(line)?.["message"];
  const content: unknown = isObject(message) ? message["content"] : undefined;
  return Array.isArray(content) ? content.filter(isObject) : [];
}

export const countSubAgents: CountSubAgents = (transcript) => {
  const started = new Set<unknown>();
  for (const part of transcript.split("\n").flatMap(partsOf)) {
    if (part["type"] === "tool_use" && part["name"] === "Agent")
      started.add(part["id"]);
    if (part["type"] === "tool_result" && part["is_error"] === true)
      started.delete(part["tool_use_id"]);
  }
  return started.size;
};
