// What publish does for which outcome: the table under "Publish" in the spec of the factory.
import type { DoneResult } from "./result.ts";
import type { AgentRun } from "./run-files.ts";

export type Situation = {
  /** Whether the model key is in the commits or in text or files to be published. */
  keyFound: boolean;
  agentRun: AgentRun;
  /** Whether the agent left commits that can be pushed. */
  hasCommits: boolean;
};

export type Decision = {
  /** Whether the agent's commits replace the ticket's branch. */
  push: boolean;
  /** The result to open a PR with, if there is to be one. */
  pullRequest?: DoneResult;
  /** The run ends without a trace of the agent's work: no push, no attachment, no text of it. */
  blocked?: true;
  /** What to explain on the ticket, if anything. */
  report?: AgentRun;
};

/** The first matching row applies, so rows that prevent a push belong at the top. */
export function decide({
  keyFound,
  agentRun,
  hasCommits,
}: Situation): Decision {
  if (keyFound) return { push: false, blocked: true };
  if (agentRun.outcome === "done")
    return hasCommits
      ? { push: true, pullRequest: agentRun.result }
      : {
          push: false,
          report: {
            outcome: "error",
            reason: "The agent is done without usable commits.",
          },
        };
  return { push: hasCommits, report: agentRun };
}
