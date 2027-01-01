// What publish does for which outcome: the table under "Publish" in the factory's spec, issue #24.
import type { DoneResult } from "./result.ts";
import type { RefusedChange } from "./refused-changes.ts";
import type { AgentRun } from "./run-files.ts";
import type { Credential } from "./secrets.ts";

export type Situation = {
  /** The credentials that are in the commits or in text or files to be published. */
  found: Credential[];
  agentRun: AgentRun;
  /** Whether the agent left commits that can be pushed. */
  hasCommits: boolean;
  /** What publish itself found in the commits. */
  refusedChanges: RefusedChange[];
};

/** What the ticket is told if there is no PR. */
export type Report =
  | Exclude<AgentRun, { outcome: "done" }>
  | { outcome: "refused changes"; refusedChanges: RefusedChange[] };

export type Decision = {
  /** Whether the agent's commits replace the ticket's branch. */
  push: boolean;
  /** The result to open a PR with, if there is to be one. */
  pullRequest?: DoneResult;
  /** How many sub-agents the transcript of that work shows, if that is known. */
  subAgents?: number | undefined;
  /** The run ends without a trace of the agent's work: no push, no attachment, no text of it. */
  blocked?: true;
  /** What to explain on the ticket, if anything. */
  report?: Report;
  /** Whether the commits are attached to the Actions run, which makes them public. */
  attachPatch?: boolean;
};

/** The first matching row applies, so rows that prevent a push belong at the top. */
export function decide(situation: Situation): Decision {
  const { found, agentRun, hasCommits, refusedChanges } = situation;
  if (found.length > 0) return { push: false, blocked: true };
  if (refusedChanges.length > 0)
    return {
      push: false,
      attachPatch: true,
      report: { outcome: "refused changes", refusedChanges },
    };
  if (agentRun.outcome === "done")
    return hasCommits
      ? {
          push: true,
          pullRequest: agentRun.result,
          subAgents: agentRun.subAgents,
        }
      : {
          push: false,
          report: {
            outcome: "error",
            reason: "The agent is done without usable commits.",
          },
        };
  return { push: hasCommits, report: agentRun };
}
