// Texts that PRs and comments share: where they come from, and what the agent says about its work,
// whether it is done or not.
import { agentItem } from "./agent-text.ts";
import type { CommonResult } from "./result.ts";
import type { RunKind } from "./run-files.ts";
import type { RunSource } from "./run-source.ts";

/** Says where a PR or comment comes from. */
export const writtenBy = (
  source: RunSource,
  kind: RunKind = "implement",
): string =>
  source === "mac"
    ? `Written by the factory task \`${kind}\` in a run on the code owner's Mac.`
    : `Written by the factory task \`${kind}\` in [this Actions run](${source.url}).`;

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
