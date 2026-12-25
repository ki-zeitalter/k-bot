import { agentItem, agentMarkdown, limitBody } from "./agent-text.ts";
import type { AgentRun } from "./run-files.ts";

/**
 * The comment about a run that would have published the model key. It gives no reason, and names
 * nothing the agent did.
 */
export function describeBlockedRun(runUrl: string): string {
  return `The factory run was blocked.\n\nWritten by the factory task \`implement\` in [this Actions run](${runUrl}).\n`;
}

/**
 * The comment that explains on the ticket why a run opened no PR. The factory's own statements come
 * first, so that nothing in the agent's text can hide them.
 */
export function describeUnsuccessfulRun(options: {
  agentRun: AgentRun;
  branch: string;
  pushed: boolean;
  runUrl: string;
  /** Says whether the transcript is attached. */
  transcriptNote: string;
}): string {
  const { agentRun, branch, pushed, runUrl, transcriptNote } = options;
  const sections = [
    `The factory run ended without a PR. Outcome: **${agentRun.outcome}**`,
    `Written by the factory task \`implement\` in [this Actions run](${runUrl}). ${transcriptNote}`,
    pushed
      ? `The commits of this run are on the branch \`${branch}\`.`
      : `This run pushed nothing. If the branch \`${branch}\` exists, it is from an earlier run.`,
    "The factory does not try again by itself. To start a new run from the current `main`, apply the label again.",
    describeDetails(agentRun),
  ];
  return limitBody(`${sections.join("\n\n")}\n`);
}

function describeDetails(agentRun: AgentRun): string {
  if (agentRun.outcome === "done")
    throw new Error("A successful run has nothing to explain.");
  if (agentRun.outcome === "failed checks") {
    const lines = agentRun.failedChecks.map(
      ({ name, problem }) => `- ${name}: ${problem}`,
    );
    return `The agent said that the work is done, but these checks did not pass:\n\n${lines.join("\n")}`;
  }
  if (agentRun.outcome !== "gave up") return agentRun.reason;

  const { reason, completed, missing, suggestedSplit } = agentRun.result;
  const sections = [
    `### Reason\n\n${agentMarkdown(reason)}`,
    `### Done\n\n${list(completed) || "Nothing."}`,
    `### Missing\n\n${list(missing) || "Nothing was named."}`,
  ];
  if (suggestedSplit.length > 0)
    sections.push(`### Suggested split\n\n${list(suggestedSplit)}`);
  return sections.join("\n\n");
}

function list(items: string[]): string {
  return items.map(agentItem).join("\n");
}
