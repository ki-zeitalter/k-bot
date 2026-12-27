// Adapter of Google's agent CLI, `agy`; the contract is at `runAgent` in ../../agent-run.ts. The
// options and settings are those of the version in .devcontainer/factory/agy-version: check them when
// you change it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { requireEnv } from "../../actions.ts";
import { isObject } from "../../json-files.ts";
import { readAdapterFiles } from "../adapter-files.ts";
import { environmentWithoutSettings, runProgram } from "../run-program.ts";
import { parseEvent } from "./events.ts";

const files = readAdapterFiles();
const { relay } = files;
if (!relay) throw new Error("The adapter needs --relay.");

/**
 * Models that `agy` does not know when it runs with an API key, because its list for that is built
 * in. They are described in its settings and chosen by their label.
 *
 * The entry for Helium was reported to work with version 1.6.1:
 * https://github.com/google-antigravity/antigravity-cli/issues/2708. Remove it once `agy` knows the
 * model by itself.
 */
const CUSTOM_MODELS: ReadonlyMap<string, { label: string }> = new Map([
  [
    "gemini-helium",
    {
      modelName: "gemini-helium",
      label: "Gemini Helium (High)",
      // With the provider that is the default, calls end in 404.
      apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
      maxTokens: 1_048_576,
      maxOutputTokens: 65_536,
      thinkingLevel: "high",
    },
  ],
]);

const SETTINGS = {
  modelProvider: "gemini",
  // The container is the sandbox. The one of `agy` cannot start inside it.
  enableTerminalSandbox: false,
  // Not Auto mode, in which a second model reviews commands.
  agentMode: "",
  customModelsConfig: { customModels: Object.fromEntries(CUSTOM_MODELS) },
};

function writeSettings(): void {
  const file = join(homedir(), ".gemini", "antigravity-cli", "settings.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(SETTINGS));
}

function runAgy(relayUrl: string): Promise<number | undefined> {
  const model = requireEnv("FACTORY_MODEL");
  const options = [
    "--dangerously-skip-permissions",
    // Writes every step at once, so that a stopped run leaves a transcript, too.
    "--output-format",
    "stream-json",
    "--model",
    CUSTOM_MODELS.get(model)?.label ?? model,
    // As an argument, because `agy` does not read its input then.
    "--print",
    readFileSync(files.prompt, "utf8"),
  ];
  return runProgram("agy", options, {
    env: {
      ...environmentWithoutSettings(),
      GOOGLE_GEMINI_BASE_URL: relayUrl,
      // `agy` does not start without one. The relay replaces it with the real key.
      GEMINI_API_KEY: "dummy-key-the-relay-has-the-real-one",
      AGY_CLI_DISABLE_AUTO_UPDATE: "true",
    },
    transcript: files.transcript,
  });
}

/**
 * `done` means only that `agy` ended its work by itself: whether it gave up is in the result file.
 * That the spend limit was reached is reported by the relay.
 */
function readOutcome(exitCode: number | undefined): "done" | "error" {
  const last = readFileSync(files.transcript, "utf8")
    .split("\n")
    .map((line) => parseEvent(line))
    .findLast((event) => event?.event === "result")?.["result"];
  return exitCode === 0 &&
    isObject(last) &&
    last["status"] === "SUCCESS" &&
    // Says why a turn ended early.
    !last["finished_reason"]
    ? "done"
    : "error";
}

writeSettings();
writeFileSync(files.outcome, readOutcome(await runAgy(relay)));
