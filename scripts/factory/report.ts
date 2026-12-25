import type { AgentRun } from "./run-files.ts";

/** GitHub refuses comments of more than 65536 characters. */
const MAX_DETAILS = 60_000;

/** The comment that explains on the ticket why a run opened no PR. */
export function describeUnsuccessfulRun(options: {
  agentRun: AgentRun;
  branch: string;
  pushed: boolean;
  runUrl: string;
}): string {
  const { agentRun, branch, pushed, runUrl } = options;
  const details = describeDetails(agentRun);
  return `${[
    `The factory run ended without a PR. Outcome: **${agentRun.outcome}**`,
    details.length > MAX_DETAILS
      ? `${details.slice(0, MAX_DETAILS)}\n\n(Shortened, because the text is too long for a comment.)`
      : details,
    pushed
      ? `The commits of this run are on the branch \`${branch}\`.`
      : `This run pushed nothing. If the branch \`${branch}\` exists, it is from an earlier run.`,
    "The factory does not try again by itself. To start a new run from the current `main`, apply the label again.",
    `---\n\nWritten by the factory task \`implement\` in [this Actions run](${runUrl}).`,
  ].join("\n\n")}\n`;
}

function describeDetails(agentRun: AgentRun): string {
  if (agentRun.outcome === "done")
    throw new Error("A successful run has nothing to explain.");
  if (agentRun.outcome === "failed checks") {
    const lines = agentRun.failedChecks.map(
      ({ name, problem }) => `${name}: ${problem}`,
    );
    return `The agent said that the work is done, but these checks did not pass:\n\n${list(lines)}`;
  }
  if (agentRun.outcome !== "gave up") return agentRun.reason;

  const { reason, completed, missing, suggestedSplit } = agentRun.result;
  const sections = [
    `### Reason\n\n${reason.trim()}`,
    `### Done\n\n${list(completed) || "Nothing."}`,
    `### Missing\n\n${list(missing) || "Nothing was named."}`,
  ];
  if (suggestedSplit.length > 0)
    sections.push(`### Suggested split\n\n${list(suggestedSplit)}`);
  return sections.join("\n\n");
}

function list(items: string[]): string {
  return items
    .map((item) => `- ${item.trim().replaceAll("\n", "\n  ")}`)
    .join("\n");
}
