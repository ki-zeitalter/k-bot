import {
  agentCode,
  agentItem,
  agentMarkdown,
  limitBody,
} from "./agent-text.ts";
import type { Report } from "./decision.ts";
import type { Result } from "./result.ts";
import { PATCH_NAME, type RunKind } from "./run-files.ts";
import type { RunSource } from "./run-source.ts";
import { describeWork, listSection, writtenBy } from "./work-text.ts";

/**
 * The comment about a run that would have published a credential. It gives no reason, and names
 * nothing the agent did.
 */
export function describeBlockedRun(source: RunSource, kind: RunKind): string {
  return `The factory run was blocked.\n\n${writtenBy(source, kind)}\n`;
}

/** The comment for a ticket that prepare refused. */
export function describeRefusal(options: {
  /** One full sentence each. */
  reasons: string[];
  source: RunSource;
  kind: RunKind;
}): string {
  return `The factory refused this ticket, and the agent did not start:

${options.reasons.map((reason) => `- ${reason}`).join("\n")}

To try again, solve this, read the whole ticket and apply the label again.

${writtenBy(options.source, options.kind)}
`;
}

/** Only a ticket can be built by command, not scanned for. */
export const describeRetry = (source: RunSource, kind: RunKind): string =>
  `The factory does not try again by itself. To start a new ${kind === "scan" ? "scan of" : "run from"} the current \`main\`, ${source === "mac" && kind === "implement" ? "run the command again or apply the label" : "apply the label again"}.`;

/** What is on the ticket's branch. */
function describeBranch(branch: string, pushed: boolean): string {
  return pushed
    ? `The commits of this run are on the branch \`${branch}\`.`
    : `This run pushed nothing. If the branch \`${branch}\` exists, it is from an earlier run.`;
}

/**
 * The comment about a run whose result GitHub did not accept, or that broke while publishing. It has
 * nothing from the agent, because that may be the reason and may not have been searched for the key.
 */
export function describeFailedPublishing(options: {
  branch: string;
  pushed: boolean;
  source: RunSource;
}): string {
  const { branch, pushed, source } = options;
  const sections = [
    "The factory run ended, but could not publish its result. Outcome: **error**",
    `${writtenBy(source, "implement")} ${source === "mac" ? "The terminal there shows" : "Its log says"} what went wrong.`,
    describeBranch(branch, pushed),
    describeRetry(source, "implement"),
  ];
  return `${sections.join("\n\n")}\n`;
}

/** The comment about a run that ended before it could publish anything, not even a reason. */
export function describeBrokenRun(source: RunSource, kind: RunKind): string {
  const sections = [
    "The factory run for this label broke off, for example because the computer was switched off. If it published a result, that is above.",
    writtenBy(source, kind),
    describeRetry(source, kind),
  ];
  return `${sections.join("\n\n")}\n`;
}

/**
 * The comment that explains on the ticket why a run opened no PR. The factory's own statements come
 * first, so that nothing in the agent's text can hide them.
 */
export function describeUnsuccessfulRun(options: {
  report: Report;
  branch: string;
  pushed: boolean;
  source: RunSource;
  /** Says whether the transcript is attached. */
  transcriptNote: string;
}): string {
  const { report, branch, pushed, source, transcriptNote } = options;
  const sections = [
    `The factory run ended without a PR. Outcome: **${report.outcome}**`,
    `${writtenBy(source, "implement")} ${transcriptNote}`,
    describeBranch(branch, pushed),
    describeRetry(source, "implement"),
    describeDetails(report, source),
  ];
  return limitBody(`${sections.join("\n\n")}\n`);
}

const items = (texts: string[]) => texts.map(agentItem);

function describeDetails(report: Report, source: RunSource): string {
  if (report.outcome === "refused changes") {
    const lines = report.refusedChanges.map(
      ({ path, reason, subject }) =>
        `- ${agentCode(path)}: ${reason}${subject ? ` (${agentCode(subject)})` : ""}`,
    );
    return `Only humans may change the files below, but at least one commit does, even if a later one reverts it. The change is ${source === "mac" ? "on the code owner's Mac" : "attached to the Actions run"} as \`${PATCH_NAME}\`; read it before you apply anything from it.\n\n${lines.join("\n")}`;
  }
  if (report.outcome === "failed checks") {
    const lines = report.failedChecks.map(
      ({ name, problem }) => `- ${name}: ${problem}`,
    );
    return `The agent said that the work is done, but these checks did not pass:\n\n${lines.join("\n")}`;
  }
  if (report.outcome === "gave up") return describeResult(report.result);
  if (report.outcome === "limit reached" && report.result)
    return `${report.reason}\n\n${describeResult(report.result)}`;
  return report.reason;
}

/** What the agent says about work that does not become a PR. */
function describeResult(result: Result): string {
  if (result.outcome === "done")
    return [
      "The agent said that the work is done, but something may be missing.",
      `### Summary\n\n${agentMarkdown(result.summary)}`,
      ...describeWork(result, "###"),
    ].join("\n\n");
  return [
    `### Reason\n\n${agentMarkdown(result.reason)}`,
    `### Summary\n\n${agentMarkdown(result.summary)}`,
    `### Done\n\n${items(result.completed).join("\n") || "Nothing."}`,
    `### Missing\n\n${items(result.missing).join("\n") || "Nothing was named."}`,
    ...listSection("### Suggested split", items(result.suggestedSplit)),
    ...describeWork(result, "###"),
  ].join("\n\n");
}
