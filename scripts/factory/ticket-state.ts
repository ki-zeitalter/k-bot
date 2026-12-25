// Finds reasons why a ticket should not be built now, whatever its text says.
import { requireEnv } from "./actions.ts";
import type { GitHub } from "./github.ts";

type Blocker = {
  number: number;
  state: "OPEN" | "CLOSED";
  repository: { nameWithOwner: string };
};
const BLOCKERS =
  "blockedBy(PAGE) { totalCount nodes { number state repository { nameWithOwner } } }";

const SUB_ISSUES = "subIssues(PAGE) { totalCount nodes { number } }";

/** How GitHub links a ticket in a comment. */
function reference({ number, repository }: Blocker): string {
  const { nameWithOwner } = repository;
  return nameWithOwner === requireEnv("GITHUB_REPOSITORY")
    ? `#${number}`
    : `${nameWithOwner}#${number}`;
}

/** Returns one full sentence for each reason to refuse the ticket. */
export async function findStateRefusals(
  github: GitHub,
  ticket: number,
  /** The factory's branch for this ticket. */
  branch: string,
): Promise<string[]> {
  const refusals: string[] = [];

  const blockers = await github.queryTicketList<Blocker>(
    ticket,
    "Blockers",
    BLOCKERS,
  );
  const open = blockers.filter(({ state }) => state !== "CLOSED");
  if (open.length > 0)
    refusals.push(
      `The ticket has open blockers: ${open.map(reference).join(", ")}.`,
    );

  const subIssues = await github.queryTicketList<{ number: number }>(
    ticket,
    "SubIssues",
    SUB_ISSUES,
  );
  if (subIssues.length > 0)
    refusals.push(
      "The ticket is split into sub-issues, which are built one by one instead.",
    );

  const pullRequests = await github.openPullRequestsFrom(branch);
  if (pullRequests.length > 0)
    refusals.push(
      `The factory already has an open PR for this ticket: ${pullRequests.join(", ")}.`,
    );

  return refusals;
}
