import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { DoneResult, GaveUpResult } from "../../../result.ts";
import { DUMMY_MODEL_KEY, type Outcome, type Scenario } from "../fake-agent.ts";

/** What the fake agent does in one commit. */
export type Step = {
  /** Files to write; `null` deletes one. */
  files?: Record<string, string | null>;
  /** A shell command, run after writing the files. */
  run?: string;
};

export type Script = {
  steps: Step[];
  outcome?: Outcome;
  /** Fields of the result file that differ from the usual ones. */
  result?: Partial<Omit<DoneResult, "outcome"> & Omit<GaveUpResult, "outcome">>;
};

/** The file with the `Script`. Tests push it to `main`; the real repo has none. */
export const SCRIPT_FILE = "fake-agent-script.json";

/** Stands for the model key in a script, so that the key is not already on `main`. */
export const MODEL_KEY = "{{model key}}";

/** Does what the script in the repo says, for tests that need many small variations. */
export const scenario: Scenario = (agent) => {
  const script: Script = JSON.parse(
    readFileSync(SCRIPT_FILE, "utf8").replaceAll(MODEL_KEY, DUMMY_MODEL_KEY),
  );
  for (const { files = {}, run } of script.steps) {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(path), { recursive: true });
      if (content === null) rmSync(path);
      else writeFileSync(path, content);
    }
    if (run) execFileSync("sh", ["-ec", run], { stdio: "inherit" });
    execFileSync("git", ["add", "--all", "--force"]);
    execFileSync("git", ["commit", "--quiet", "--allow-empty", "-m", "Step"]);
  }
  const outcome = script.outcome ?? "done";
  agent.writeResult(
    outcome === "gave up"
      ? agent.gaveUpResult(script.result)
      : agent.doneResult(script.result),
  );
  return outcome;
};
