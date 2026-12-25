// What the agent says about its work, whether it is done or not, as sections for a PR or comment.
import { agentItem } from "./agent-text.ts";
import type { CommonResult } from "./result.ts";

/** A section with a list, or nothing if the list is empty. `heading` includes its level. */
export function listSection(heading: string, items: string[]): string[] {
  return items.length === 0 ? [] : [`${heading}\n\n${items.join("\n")}`];
}

export function describeWork(
  result: CommonResult,
  level: "##" | "###",
): string[] {
  return [
    ...listSection(`${level} Assumptions`, result.assumptions.map(agentItem)),
    ...listSection(
      `${level} Test seams that were not agreed`,
      result.seams.added.map(({ seam, reason }) =>
        agentItem(`${seam.trimEnd()}\nReason: ${reason.trimStart()}`),
      ),
    ),
    ...listSection(
      `${level} Open review findings`,
      result.openFindings.map(agentItem),
    ),
    ...listSection(
      `${level} Notes on glossary and ADRs`,
      result.notes.map(agentItem),
    ),
  ];
}
