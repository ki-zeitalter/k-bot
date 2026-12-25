import {
  agentCode,
  agentItem,
  agentLine,
  agentMarkdown,
} from "./agent-text.ts";
import type { CommitChanges, TestChange } from "./commit-changes.ts";
import type { DoneResult } from "./result.ts";

/** A section with a list, or nothing if the list is empty. */
function listSection(heading: string, items: string[]): string[] {
  return items.length === 0 ? [] : [`## ${heading}\n\n${items.join("\n")}`];
}

function describeTestChange(change: TestChange): string {
  const target = change.kind === "moved" ? ` to ${agentCode(change.to)}` : "";
  return `- ${change.kind}: ${agentCode(change.path)}${target}`;
}

/**
 * The title and text of the factory's PR. The factory's own statements come first, so that nothing
 * in the agent's text, such as an open code block, can hide or change them.
 */
export function describePullRequest(options: {
  ticket: number;
  runUrl: string;
  result: DoneResult;
  changes: CommitChanges;
}): { title: string; body: string } {
  const { ticket, runUrl, result, changes } = options;
  const reviewer = result.reviewedBySubAgents
    ? "Sub-agents did the self-review."
    : "The agent reviewed its work without sub-agents.";
  const sections = [
    `Closes #${ticket}`,
    `Written by the factory task \`implement\` for #${ticket} in [this Actions run](${runUrl}). ${reviewer}`,
    ...listSection(
      "Changed and deleted tests",
      changes.tests.map(describeTestChange),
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
    title: agentLine(result.pullRequest.title) || `Implement #${ticket}`,
    body: `${sections.join("\n\n")}\n`,
  };
}
