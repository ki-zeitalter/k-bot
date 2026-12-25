// Adapter of Claude Code; the contract is at `runAgent` in ../../agent-run.ts. The options are those of the
// version in .devcontainer/factory/claude-code-version: check them when you change it.
import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { requireEnv } from "../../actions.ts";
import { parseEvent } from "./events.ts";

const file = { type: "string", default: "" } as const;
const { values: files } = parseArgs({
  options: {
    prompt: file,
    // The prompt names these two, so there is nothing to do with them here.
    "result-schema": file,
    result: file,
    transcript: file,
    outcome: file,
  },
});

const OPTIONS = [
  "--print",
  "--model",
  requireEnv("FACTORY_MODEL"),
  "--max-budget-usd",
  requireEnv("FACTORY_SPEND_LIMIT_USD"),
  // Writes every step at once, so that a stopped run leaves a transcript, too.
  "--output-format",
  "stream-json",
  "--verbose",
  // Neither the settings and hooks in `.claude/` nor any CLAUDE.md. They are for developers and
  // demand tools that do not exist here. The run prompt names what the agent has to read.
  "--setting-sources",
  "",
  "--strict-mcp-config",
  // Without WebSearch: it runs on Anthropic's side, where the container's firewall does not count.
  "--tools",
  "Bash,Read,Edit,Write,Agent",
  "--permission-mode",
  "bypassPermissions",
  "--permission-prompts",
  "none",
  "--no-session-persistence",
];

/** The container's variables without the factory's settings, and with Claude Code's own. */
function environment(): NodeJS.ProcessEnv {
  const inherited = Object.entries(process.env).filter(
    ([name]) => !name.startsWith("FACTORY_"),
  );
  return {
    ...Object.fromEntries(inherited),
    // A pasted key may end with a line end.
    ANTHROPIC_API_KEY: requireEnv("FACTORY_MODEL_KEY").trim(),
    // CLAUDE_CODE_SUBPROCESS_ENV_SCRUB does more, but needs bubblewrap, and that needs rights the
    // container does not have. Claude Code does not even start without it.
    CLAUDE_CODE_SHELL_PREFIX: fileURLToPath(
      new URL("without-key.sh", import.meta.url),
    ),
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    // Otherwise the session could end, or go on, with work still in the background.
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    // All checks together can take longer than the usual 2 minutes.
    BASH_DEFAULT_TIMEOUT_MS: "600000",
  };
}

/** Runs Claude Code with the prompt as input and the transcript as output, errors included. */
function runClaude(): Promise<void> {
  const prompt = openSync(files.prompt, "r");
  const transcript = openSync(files.transcript, "a");
  return new Promise((resolve) => {
    const claude = spawn("claude", OPTIONS, {
      env: environment(),
      stdio: [prompt, transcript, transcript],
    });
    const finish = () => {
      closeSync(prompt);
      closeSync(transcript);
      resolve();
    };
    claude.on("error", (error) => {
      console.error(error);
      finish();
    });
    claude.on("exit", finish);
  });
}

/**
 * The outcome according to Claude Code's result events. `done` means only that Claude ended its
 * work by itself: whether it gave up is in the result file.
 */
function readOutcome(): "done" | "limit reached" | "error" {
  const results = readFileSync(files.transcript, "utf8")
    .split("\n")
    .map((line) => parseEvent(line))
    .filter((event) => event?.type === "result");
  if (results.some((result) => result?.["subtype"] === "error_max_budget_usd"))
    return "limit reached";
  const last = results.at(-1);
  // After an error of the API, the subtype is `success`, too.
  return last?.["subtype"] === "success" && last["is_error"] === false
    ? "done"
    : "error";
}

await runClaude();
writeFileSync(files.outcome, readOutcome());
