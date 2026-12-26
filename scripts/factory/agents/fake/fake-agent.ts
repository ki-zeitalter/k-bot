import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import type { DoneResult, GaveUpResult } from "../../result.ts";

/** The outcome that the adapter reports. */
export type Outcome = "done" | "gave up" | "limit reached" | "error";

/** What the fake agent does. */
export type Scenario = (agent: FakeAgent) => Outcome | Promise<Outcome>;

export type FakeAgent = ReturnType<typeof createFakeAgent>;

/** Stand-ins for the factory's secrets, for tests. The fake agent never gets the real ones. */
export const DUMMY_MODEL_KEY = "dummy-model-key-which-opens-nothing";
export const DUMMY_SPEND_LIMIT = "987654.31";

/** The file of `commitBrokenFile`. */
export const BROKEN_FILE = "fake-agent.json";

/** Commits files, given as path and content. */
function commit(
  message: string,
  contents: Record<string, string | Buffer>,
): void {
  for (const [path, content] of Object.entries(contents)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  execFileSync("git", ["add", "--all"]);
  execFileSync("git", ["commit", "--quiet", "--message", message]);
}

/** A valid result of an agent that gave up; scenarios can replace single fields. */
function gaveUpResult(changes: Partial<GaveUpResult> = {}): GaveUpResult {
  return {
    outcome: "gave up",
    summary: "Added one file of several.",
    seams: { agreed: [], added: [] },
    assumptions: [],
    openFindings: [],
    reviewedBySubAgents: false,
    notes: [],
    reason: "The work does not fit one run.",
    completed: ["The fake agent's file"],
    missing: ["Everything else"],
    suggestedSplit: ["One ticket for the jump", "One ticket for the landing"],
    ...changes,
  };
}

/** What scenarios can do. The current folder is the agent's repo. */
export function createFakeAgent(files: {
  prompt: string;
  result: string;
  transcript: string;
  relay?: string | undefined;
}) {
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

  /** Sends a small model call to the relay and returns the status of the answer. */
  async function callRelay(): Promise<number> {
    if (!files.relay) throw new Error("The adapter got no --relay.");
    const response = await fetch(
      `${files.relay}/v1beta/models/gemini-4-carbon:generateContent`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": "dummy-key-of-the-fake-agent",
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Say hello." }] }],
        }),
      },
    );
    await response.arrayBuffer();
    return response.status;
  }

  return {
    commit,
    callRelay,
    addToTranscript(text: string) {
      appendFileSync(files.transcript, `${text}\n`);
    },
    writeResult,
    doneResult,
    gaveUpResult,
    /** The usual work: one harmless commit, which passes all checks. */
    commitFile() {
      const start = execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
      });
      commit("Add the fake agent's file", {
        "fake-agent.txt": `The fake agent started from commit ${start}`,
      });
    },
    /** Commits a file that is not valid JSON, so formatting it fails and with it `check:all`. */
    commitBrokenFile() {
      commit("Add a broken file", { [BROKEN_FILE]: "{\n" });
    },
  };
}
