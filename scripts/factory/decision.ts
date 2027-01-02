// What publish does for which outcome of building a ticket: the table under "Publish" in the factory's
// spec, issue #24. Its first row, a credential that was found, is the same for every run: see publish.ts.
import type { DoneResult } from "./result.ts";
import type { RefusedChange } from "./refused-changes.ts";
import type { BuildRun } from "./run-files.ts";

export type Situation = {
  agentRun: BuildRun;
  /** Whether the agent left commits that can be pushed. */
  hasCommits: boolean;
  /** What publish itself found in the commits. */
  refusedChanges: RefusedChange[];
};

/** What the ticket is told if there is no PR. */
export type Report =
  | Exclude<BuildRun, { outcome: "done" }>
  | { outcome: "refused changes"; refusedChanges: RefusedChange[] };

export type Decision = {
  /** Whether the agent's commits replace the ticket's branch. */
  push: boolean;
  /** The result to open a PR with, if there is to be one. */
  pullRequest?: DoneResult;
  /** How many sub-agents the transcript of that work shows, if that is known. */
  subAgents?: number | undefined;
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
