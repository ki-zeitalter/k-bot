import {
  agentCode,
  agentItem,
  agentTitle,
  agentMarkdown,
  limitBody,
} from "./agent-text.ts";
import type { CommitChanges, TestChange } from "./commit-changes.ts";
import type { PackageChange, PackageChanges } from "./package-changes.ts";
import type { DoneResult } from "./result.ts";

/** Keeps the factory's own lists far below that limit, whatever the agent changed. */
const MAX_LIST_LENGTH = 50;

function limitList(items: string[]): string[] {
  const more = items.length - MAX_LIST_LENGTH;
  return more > 0
    ? [...items.slice(0, MAX_LIST_LENGTH), `- and ${more} more`]
    : items;
}

/** A section with a list, or nothing if the list is empty. */
function listSection(heading: string, items: string[]): string[] {
  return items.length === 0 ? [] : [`## ${heading}\n\n${items.join("\n")}`];
}

function describeTestChange(change: TestChange): string {
  if (change.kind !== "moved")
    return `- ${change.kind}: ${agentCode(change.path)}`;
  const { path, to, changed, disabled } = change;
  const what = `moved${changed ? " and changed" : ""}${disabled ? ", no longer runs as a test" : ""}`;
  return `- ${what}: ${agentCode(path)} to ${agentCode(to)}`;
}

function describeVersion({ wanted, locked }: PackageChange["to"]): string {
  return locked?.version && locked.version !== wanted
    ? `${agentCode(wanted)}, locked at ${agentCode(locked.version)}`
    : agentCode(wanted);
}

function describePackageChange({ name, from, to }: PackageChange): string {
  const version = describeVersion(to);
  const development = to.development ? " (development)" : "";
  if (!from) return `- new: ${agentCode(name)} ${version}${development}`;
  const change =
    describeVersion(from) === version
      ? `${version}, same version from a different source or with a different checksum`
      : `${describeVersion(from)} to ${version}`;
  return `- updated: ${agentCode(name)} ${change}${development}`;
}

function describePackages(changes: PackageChanges): string[] {
  const { added, updated } = changes.indirect;
  return [
    ...changes.unreadable.map(
      (file) =>
        `- **${agentCode(file)} could not be read**, so this list may be incomplete. Check the file by hand.`,
    ),
    ...limitList(changes.direct.map(describePackageChange)),
    ...(changes.direct.length + added + updated > 0
      ? [`- indirect packages: ${added} added, ${updated} updated`]
      : []),
  ];
}

/**
 * The title and text of the factory's PR. The factory's own statements come first, so that nothing
 * in the agent's text, such as an open code block, can hide or change them.
 */
export function describePullRequest(options: {
  ticket: number;
  runUrl: string;
  /** Says whether the transcript is attached. */
  transcriptNote: string;
  result: DoneResult;
  changes: CommitChanges;
}): { title: string; body: string } {
  const { ticket, runUrl, transcriptNote, result, changes } = options;
  const reviewer = result.reviewedBySubAgents
    ? "Sub-agents did the self-review."
    : "The agent reviewed its work without sub-agents.";
  const sections = [
    `Closes #${ticket}`,
    `Written by the factory task \`implement\` for #${ticket} in [this Actions run](${runUrl}). ${transcriptNote} ${reviewer}`,
    ...listSection("Packages", describePackages(changes.packages)),
    ...listSection(
      "Changed and deleted tests",
      limitList(changes.tests.map(describeTestChange)),
    ),
    ...listSection("Assumptions", result.assumptions.map(agentItem)),
    ...listSection(
      "Test seams that were not agreed",
      result.seams.added.map(({ seam, reason }) =>
        agentItem(`${seam.trimEnd()}\nReason: ${reason.trimStart()}`),
      ),
    ),
    ...listSection("Open review findings", result.openFindings.map(agentItem)),
    ...listSection("Notes on glossary and ADRs", result.notes.map(agentItem)),
    `## Description\n\n${agentMarkdown(result.pullRequest.description)}`,
  ];
  return {
    title: agentTitle(result.pullRequest.title) || `Implement #${ticket}`,
    body: limitBody(`${sections.join("\n\n")}\n`),
  };
}
