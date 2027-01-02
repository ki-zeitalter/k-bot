import {
  agentCode,
  agentTitle,
  agentMarkdown,
  limitBody,
} from "./agent-text.ts";
import type { CommitChanges, TestChange } from "./commit-changes.ts";
import type { PackageChange, PackageChanges } from "./package-changes.ts";
import type { DoneResult } from "./result.ts";
import type { RunSource } from "./run-source.ts";
import { describeWork, listSection, writtenBy } from "./work-text.ts";

/** Keeps the factory's own lists far below that limit, whatever the agent changed. */
const MAX_LIST_LENGTH = 50;

function limitList(items: string[]): string[] {
  const more = items.length - MAX_LIST_LENGTH;
  return more > 0
    ? [...items.slice(0, MAX_LIST_LENGTH), `- and ${more} more`]
    : items;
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

/** The code owner judges them before merging (docs/assets.md). */
const describeAssets = (assets: string[]): string[] =>
  listSection(
    "## Assets to judge\n\nRun `npm run assets:view` on this branch, and look at or listen to:",
    limitList(assets.map((name) => `- ${agentCode(name)}`)),
  );

/**
 * Who did the self-review: what the agent says, compared with the sub-agents that its transcript shows.
 * The transcript does not tell what they were for, so their number is named.
 */
function describeReviewer(
  saysSubAgents: boolean,
  started: number | undefined,
): string {
  if (!saysSubAgents) return "The agent reviewed its work without sub-agents.";
  if (started === undefined)
    return "The agent says that sub-agents did the self-review, but its transcript could not be read.";
  if (started === 0)
    return "**The agent says that sub-agents did the self-review, but its transcript shows none.**";
  return `Sub-agents did the self-review, according to the agent. Its transcript shows ${started} in the whole run.`;
}

/**
 * The title and text of the factory's PR. The factory's own statements come first, so that nothing
 * in the agent's text, such as an open code block, can hide or change them.
 */
export function describePullRequest(options: {
  ticket: number;
  source: RunSource;
  /** Says whether the transcript is attached. */
  transcriptNote: string;
  result: DoneResult;
  /** How many sub-agents the transcript shows, if that is known. */
  subAgents: number | undefined;
  changes: CommitChanges;
}): { title: string; body: string } {
  const { ticket, source, transcriptNote, result, subAgents, changes } =
    options;
  const reviewer = describeReviewer(result.reviewedBySubAgents, subAgents);
  const sections = [
    `Closes #${ticket}`,
    `${writtenBy(source, "implement")} ${transcriptNote} ${reviewer}`,
    ...describeAssets(changes.assets),
    ...listSection("## Packages", describePackages(changes.packages)),
    ...listSection(
      "## Changed and deleted tests",
      limitList(changes.tests.map(describeTestChange)),
    ),
    ...describeWork(result, "##"),
    `## Description\n\n${agentMarkdown(result.pullRequest.description)}`,
  ];
  return {
    title: agentTitle(result.pullRequest.title) || `Implement #${ticket}`,
    body: limitBody(`${sections.join("\n\n")}\n`),
  };
}
