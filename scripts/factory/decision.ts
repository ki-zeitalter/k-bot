// What publish does for which outcome: the table under "Publish" in the spec of the factory.
import type { DoneResult } from "./result.ts";
import type { RefusedChange } from "./refused-changes.ts";
import type { AgentRun } from "./run-files.ts";

export type Situation = {
  agentRun: AgentRun;
  /** Whether the agent left commits that can be pushed. */
  hasCommits: boolean;
  /** What publish itself found in the commits. */
  refusedChanges: RefusedChange[];
};

/** What the ticket is told. */
export type Report =
  AgentRun | { outcome: "refused changes"; refusedChanges: RefusedChange[] };

export type Decision = {
  /** Whether the agent's commits replace the ticket's branch. */
  push: boolean;
  /** The result to open a PR with, if there is to be one. */
  pullRequest?: DoneResult;
  /** What to explain on the ticket, if anything. */
  report?: Report;
  /** Whether the commits are attached to the Actions run, which makes them public. */
  attachPatch?: boolean;
};

/** The first matching row applies, so rows that prevent a push belong at the top. */
export function decide(situation: Situation): Decision {
  const { agentRun, hasCommits, refusedChanges } = situation;
  if (refusedChanges.length > 0)
    return {
      push: false,
      attachPatch: true,
      report: { outcome: "refused changes", refusedChanges },
    };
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
