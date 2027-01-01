import { isObject, type JsonObject } from "../../json-files.ts";
import type { CountSubAgents, RemoveCosts } from "../../transcript.ts";
import { removeCostsFromEvents } from "../event-costs.ts";
import { parseEvent, subAgentsOf } from "./events.ts";

/**
 * Joins the parts in which `agy` streams a text, because a number can be cut in two. The text then
 * stands where its first part was.
 */
function joinTexts(transcript: string): string {
  const firstParts = new Map<string, JsonObject>();
  const lines = transcript.split("\n").map((line) => {
    const event = parseEvent(line);
    const step = event?.["step_update"];
    if (!isObject(step) || typeof step["text_delta"] !== "string")
      return () => line;
    const id = JSON.stringify([step["conversation_id"], step["step_index"]]);
    const first = firstParts.get(id);
    if (first) {
      Object.assign(first, step, {
        text_delta: `${String(first["text_delta"])}${step["text_delta"]}`,
      });
      return undefined;
    }
    firstParts.set(id, step);
    // Only once all parts are there.
    return () => JSON.stringify(event);
  });
  return lines.flatMap((line) => (line ? [line()] : [])).join("\n");
}

export const removeCosts: RemoveCosts = (transcript) =>
  removeCostsFromEvents(joinTexts(transcript), parseEvent);

/** Each is a conversation of its own. */
export const countSubAgents: CountSubAgents = (transcript) =>
  new Set(
    transcript.split("\n").flatMap((line) => {
      const step = parseEvent(line)?.["step_update"];
      return isObject(step) && step["state"] === "DONE"
        ? subAgentsOf(step).map((subAgent) => subAgent["conversation_id"])
        : [];
    }),
  ).size;
