// Finds reasons why a ticket should not be built now, whatever its text says.
import {
  INTERACTIVE_LABEL,
  MAC_IMPLEMENT_LABEL,
  requireEnv,
  SCAN_LABEL,
  TRIGGER_LABEL,
} from "./actions.ts";
import type { Blocker, GitHub } from "./github.ts";

/** How GitHub links a ticket in a comment. */
function reference({ number, repository }: Blocker): string {
  const { nameWithOwner } = repository;
  return nameWithOwner === requireEnv("GITHUB_REPOSITORY")
    ? `#${number}`
    : `${nameWithOwner}#${number}`;
}

/** The labels that start a run, and what that run may be doing. A ticket must have only one of them. */
const RUN_BY_LABEL = new Map([
  [TRIGGER_LABEL, "a run on GitHub may be building it"],
  [MAC_IMPLEMENT_LABEL, "a run on the code owner's Mac may be building it"],
  [SCAN_LABEL, "an Architecture Scan on the code owner's Mac may be using it"],
]);

/** Returns one full sentence for each reason to refuse the ticket. */
export async function findStateRefusals(
  github: GitHub,
  ticket: number,
  /** The factory's branch for this ticket. */
  branch: string,
  /** The label that started this run, if one did. */
  label?: string,
): Promise<string[]> {
  const refusals: string[] = [];

  const blockers = await github.blockers(ticket);
  const open = blockers.filter(({ state }) => state !== "CLOSED");
  if (open.length > 0)
    refusals.push(
      `The ticket has open blockers: ${open.map(reference).join(", ")}.`,
    );

  const subIssues = await github.subIssues(ticket);
  if (subIssues.length > 0)
    refusals.push(
      "The ticket is split into sub-issues, which are built one by one instead.",
    );

  const pullRequests = await github.openPullRequestsFrom(branch);
  if (pullRequests.length > 0)
    refusals.push(
      `The factory already has an open PR for this ticket: ${pullRequests.join(", ")}.`,
    );

  const labels = await github.labels(ticket);
  if (labels.includes(INTERACTIVE_LABEL))
    refusals.push(
      `The ticket has the label \`${INTERACTIVE_LABEL}\`: it needs something that the factory's agents may not do. Build it in an interactive session.`,
    );

  for (const name of labels) {
    const other = RUN_BY_LABEL.get(name);
    if (other && name !== label)
      refusals.push(`The ticket has the label \`${name}\`, so ${other}.`);
  }

  return refusals;
}
