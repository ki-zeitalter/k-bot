import { agentItem, agentLine, agentMarkdown } from "./agent-text.ts";
import type { DoneResult } from "./result.ts";

/** A section with a list, or nothing if the list is empty. */
function listSection(heading: string, items: string[]): string[] {
  return items.length === 0 ? [] : [`## ${heading}\n\n${items.join("\n")}`];
}

/** The title and text of the factory's PR. */
export function describePullRequest(options: {
  ticket: number;
  runUrl: string;
  result: DoneResult;
}): { title: string; body: string } {
  const { ticket, runUrl, result } = options;
  const reviewer = result.reviewedBySubAgents
    ? "Sub-agents did the self-review."
    : "The agent reviewed its work without sub-agents.";
  const sections = [
    `Closes #${ticket}`,
    `Written by the factory task \`implement\` for #${ticket} in [this Actions run](${runUrl}). ${reviewer}`,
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
    title: agentLine(result.pullRequest.title),
    body: `${sections.join("\n\n")}\n`,
  };
}
