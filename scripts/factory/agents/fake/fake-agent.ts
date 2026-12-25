import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { DoneResult } from "../../result.ts";

/** What the fake agent does. Returns the outcome that the adapter reports. */
export type Scenario = (
  agent: FakeAgent,
) => "done" | "gave up" | "limit reached" | "error";

export type FakeAgent = ReturnType<typeof createFakeAgent>;

/** Commits files, given as path and content. */
function commit(message: string, contents: Record<string, string>): void {
  for (const [path, content] of Object.entries(contents)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  execFileSync("git", ["add", "--all"]);
  execFileSync("git", ["commit", "--quiet", "--message", message]);
}

/** What scenarios can do. The current folder is the agent's repo. */
export function createFakeAgent(files: { prompt: string; result: string }) {
  /** The texts the agent was given, for tests to see in the PR. */
  function quoteInput(): string {
    const folder = dirname(files.prompt);
    return readdirSync(folder)
      .filter((name) => name.endsWith(".md") && name !== basename(files.prompt))
      .map((name) => {
        const text = readFileSync(join(folder, name), "utf8").trim();
        return `The agent was given \`${name}\`:\n\n~~~~~~text\n${text}\n~~~~~~`;
      })
      .join("\n\n");
  }

  /** Writes any value as result file. */
  function writeResult(result: unknown): void {
    writeFileSync(files.result, JSON.stringify(result));
  }

  /** A valid result; scenarios can replace single fields. */
  function doneResult(changes: Partial<DoneResult> = {}): DoneResult {
    return {
      outcome: "done",
      summary: "Added one file.",
      seams: { agreed: [], added: [] },
      assumptions: [],
      openFindings: [],
      reviewedBySubAgents: false,
      notes: [],
      pullRequest: {
        title: "Add the fake agent's file",
        description: `The fake agent added one file.\n\n${quoteInput()}`,
      },
      ...changes,
    };
  }

  return {
    commit,
    writeResult,
    doneResult,
    /** The usual work: one harmless commit, which passes all checks. */
    commitFile() {
      const start = execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
      });
      commit("Add the fake agent's file", {
        "fake-agent.txt": `The fake agent started from commit ${start}`,
      });
    },
  };
}
