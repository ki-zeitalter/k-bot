// What `agy` did, step by step, for the dashboard on the code owner's Mac. The transcript is written in
// the container, so everything in it is untrusted.
import { isObject, type JsonObject } from "../../json-files.ts";
import type { Step } from "../../dashboard/view.ts";
import { parseEvent, subAgentsOf } from "./events.ts";

const TOOLS: Record<string, { kind: Step["kind"]; parameter: string }> = {
  run_command: { kind: "command", parameter: "CommandLine" },
  read_file: { kind: "read", parameter: "Path" },
  write_file: { kind: "write", parameter: "Path" },
};

const textOf = (value: unknown): string =>
  typeof value === "string" ? value : (JSON.stringify(value) ?? "");

const STATES: Record<string, Step["state"]> = { DONE: "done", ERROR: "failed" };

function describeTool(event: JsonObject): Step {
  const info = isObject(event["tool_info"]) ? event["tool_info"] : {};
  const parameters = isObject(info["parameters"]) ? info["parameters"] : {};
  const name = textOf(event["tool_name"]);
  const known = TOOLS[name];
  const { error } = info;
  const output = textOf(
    (isObject(error) ? error["message"] : error) ?? info["output"] ?? "",
  ).replaceAll("\r\n", "\n");
  const exitCode = /^Command exited with code (\d+)/.exec(output)?.[1];
  return {
    kind: known?.kind ?? "tool",
    text: known
      ? textOf(parameters[known.parameter] ?? "")
      : `${name} ${JSON.stringify(parameters)}`,
    state:
      exitCode !== undefined && exitCode !== "0"
        ? "failed"
        : (STATES[textOf(event["state"])] ?? "running"),
    output: output.replace(
      /^Command exited with code 0\.\s*(Command output:\n)?/,
      "",
    ),
  };
}

function describeSubAgents(event: JsonObject): Step {
  const roles = subAgentsOf(event).map(({ role }) => textOf(role ?? "unnamed"));
  return {
    kind: "tool",
    text: `Sub-agents: ${roles.join(", ") || "unknown"}`,
    state: STATES[textOf(event["state"])] ?? "running",
  };
}

/** The steps so far. A text that `agy` streams in parts becomes one message. */
export function readSteps(transcript: string): Step[] {
  const steps = new Map<string, Step>();
  for (const [index, line] of transcript.split("\n").entries()) {
    const event = parseEvent(line);
    if (!event) {
      // `agy` also writes messages between its events. A cut-off event is none.
      if (line.trim() !== "" && !line.startsWith("{"))
        steps.set(`line ${index}`, {
          kind: "note",
          text: line.trim(),
          state: "done",
        });
      continue;
    }
    const update = event["step_update"];
    if (!isObject(update)) continue;
    const id = JSON.stringify([
      update["conversation_id"],
      update["step_index"],
    ]);
    const seconds = Number(update["duration_seconds"]);
    const time = seconds > 0 ? { seconds } : {};
    if (update["step_type"] === "tool")
      steps.set(id, { ...describeTool(update), ...time });
    // The time is only how long the start took, so it is left out.
    else if (update["step_type"] === "subagent")
      steps.set(id, describeSubAgents(update));
    else if (typeof update["text_delta"] === "string")
      steps.set(id, {
        kind: "message",
        text: `${steps.get(id)?.text ?? ""}${update["text_delta"]}`,
        state: "done",
        ...time,
      });
  }
  return [...steps.values()].filter(({ text }) => text.trim() !== "");
}
