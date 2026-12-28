// What the two adapters for `agy` share: with an API key (this folder) and with a Google login
// (../gemini-login). The options are those of the version in .devcontainer/factory/agy-version: check
// them when you change it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isObject } from "../../json-files.ts";
import type { readAdapterFiles } from "../adapter-files.ts";
import { environmentWithoutSettings, runProgram } from "../run-program.ts";
import { parseEvent } from "./events.ts";

type AdapterFiles = ReturnType<typeof readAdapterFiles>;

export const COMMON_SETTINGS = {
  // The container is the sandbox. The one of `agy` cannot start inside it.
  enableTerminalSandbox: false,
  // Not Auto mode, in which a second model reviews commands.
  agentMode: "",
};

export function writeSettings(settings: object): void {
  const file = join(homedir(), ".gemini", "antigravity-cli", "settings.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings));
}

/** Lets `agy` work on the prompt. Returns its exit code. */
export function runAgy(
  files: AdapterFiles,
  model: string,
  variables: Record<string, string>,
): Promise<number | undefined> {
  const options = [
    "--dangerously-skip-permissions",
    // Writes every step at once, so that a stopped run leaves a transcript, too.
    "--output-format",
    "stream-json",
    "--model",
    model,
    // As an argument, because `agy` does not read its input then.
    "--print",
    readFileSync(files.prompt, "utf8"),
  ];
  return runProgram("agy", options, {
    env: { ...environmentWithoutSettings(), ...variables },
    transcript: files.transcript,
  });
}

/** What `agy` said at the end, if it got that far. */
export function readLastResult(files: AdapterFiles) {
  const last = readFileSync(files.transcript, "utf8")
    .split("\n")
    .map((line) => parseEvent(line))
    .findLast((event) => event?.event === "result")?.["result"];
  return isObject(last) ? last : undefined;
}

/**
 * `done` means only that `agy` ended its work by itself: whether it gave up is in the result file.
 */
export function readOutcome(
  files: AdapterFiles,
  exitCode: number | undefined,
): "done" | "error" {
  const last = readLastResult(files);
  return exitCode === 0 &&
    last?.["status"] === "SUCCESS" &&
    // Says why a turn ended early.
    !last["finished_reason"]
    ? "done"
    : "error";
}
