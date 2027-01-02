// The texts of an Architecture Scan on GitHub. The factory's own statements come first, so that nothing in
// the agent's text can hide them.
import { INTERACTIVE_LABEL } from "../actions.ts";
import {
  agentCode,
  agentItem,
  agentMarkdown,
  agentTitle,
  limitBody,
} from "../agent-text.ts";
import { describeRetry } from "../report.ts";
import type { Stopped } from "../run-files.ts";
import type { RunSource } from "../run-source.ts";
import { listSection, writtenBy } from "../work-text.ts";
import type { ProtectedFile } from "./buildable.ts";
import type { AdrSuggestion, Finding } from "./result.ts";

/** Something the scan does not propose, with the reason of the factory or the agent. */
export type LeftOut = { title: string; reason: string };

const section = (heading: string, text: string) =>
  `## ${heading}\n\n${agentMarkdown(text)}`;

/** Why the finding has the label `interactive-only`, or nothing if it has not. */
const describeInteractive = (
  { interactiveOnly }: Finding,
  protectedFiles: ProtectedFile[],
) =>
  listSection(
    `**The factory cannot build this finding**, so it has the label \`${INTERACTIVE_LABEL}\`:`,
    [
      ...protectedFiles.map(
        ({ file, protection }) =>
          `- The factory's agents may not change ${agentCode(file)} (${protection}).`,
      ),
      ...interactiveOnly.map(agentItem),
    ],
  );

/** The ticket for a finding. Its scan is a plain link, because a parent would be read as its spec. */
export function describeFinding(
  finding: Finding,
  {
    scan,
    source,
    protectedFiles,
  }: { scan: number; source: RunSource; protectedFiles: ProtectedFile[] },
): { title: string; body: string } {
  const sections = [
    `Found by the Architecture Scan #${scan}. ${writtenBy(source, "scan")}`,
    `**Strength:** ${finding.strength}`,
    ...(finding.oldFinding
      ? [
          `This friction was removed before and came back: ${finding.oldFinding}`,
        ]
      : []),
    ...describeInteractive(finding, protectedFiles),
    `## Files\n\n${finding.files.map((file) => `- ${agentCode(file)}`).join("\n")}`,
    section("Problem", finding.problem),
    section("Solution", finding.solution),
    section("Benefits", finding.benefits),
    section("Before", finding.before),
    section("After", finding.after),
    `## Acceptance criteria\n\n${finding.acceptanceCriteria.map((text) => agentItem(`[ ] ${text.trim()}`)).join("\n")}`,
    section("How to test it", finding.tests),
    ...listSection(
      "## Later steps\n\nThis ticket is only a first step. Not part of it, and left for other tickets:",
      finding.laterSteps.map(agentItem),
    ),
  ];
  return {
    title: agentTitle(finding.title),
    body: limitBody(`${sections.join("\n\n")}\n`),
  };
}

/** Finds the files in the body of a finding, as the function above lists them. */
export function readFiles(body: string): string[] {
  const list = /^## Files\n+((?:- .*(?:\n|$))+)/m.exec(body)?.[1] ?? "";
  return [...list.matchAll(/^- (`+)(.+)\1 *$/gm)].map(([, , file = ""]) =>
    file.trim(),
  );
}

/** GitHub shows the title and the state of a ticket that is a list item of its own. */
const listTickets = (numbers: number[]) =>
  numbers.map((number) => `- #${number}`).join("\n");

const describeCount = (count: number) =>
  count === 1 ? "1 finding" : `${count || "no"} findings`;

/** The comment about a scan that has done its work, with findings or without. */
export function describeScan(options: {
  filed: number[];
  leftOut: LeftOut[];
  adrSuggestions: AdrSuggestion[];
  source: RunSource;
  /** Says what became of the transcript. */
  transcriptNote: string;
}): string {
  const { filed, leftOut, adrSuggestions, source, transcriptNote } = options;
  const sections = [
    `The Architecture Scan is done and filed ${describeCount(filed.length)}${filed.length > 0 ? `:\n\n${listTickets(filed)}` : "."}`,
    `${writtenBy(source, "scan")} ${transcriptNote}`,
    ...listSection(
      "### Suggested ADRs",
      adrSuggestions.map(
        ({ title, reason, rejected }) =>
          `${agentItem(`${title}: ${reason.trim()}`)} Rejected: ${rejected.join(", ")}`,
      ),
    ),
    ...listSection(
      "### Left out",
      leftOut.map(({ title, reason }) =>
        agentItem(`${title.trim()}: ${reason.trim()}`),
      ),
    ),
  ];
  return limitBody(`${sections.join("\n\n")}\n`);
}

/** The comment about a scan without a usable result. */
export function describeStoppedScan(options: {
  stopped: Stopped;
  source: RunSource;
  transcriptNote: string;
}): string {
  const { stopped, source, transcriptNote } = options;
  const sections = [
    `The Architecture Scan ended without a result and filed no findings. Outcome: **${stopped.outcome}**`,
    `${writtenBy(source, "scan")} ${transcriptNote}`,
    describeRetry(source, "scan"),
    stopped.reason,
  ];
  return limitBody(`${sections.join("\n\n")}\n`);
}

/** The comment if GitHub refused a part of the result. It has nothing from the agent. */
export function describeFailedScan(options: {
  filed: number[];
  source: RunSource;
}): string {
  const { filed, source } = options;
  const sections = [
    "The Architecture Scan ended, but could not publish its whole result. Outcome: **error**",
    filed.length > 0
      ? `Before that, it filed ${describeCount(filed.length)}:\n\n${listTickets(filed)}`
      : "It filed no findings.",
    `${writtenBy(source, "scan")} Its log there says what went wrong.`,
    describeRetry(source, "scan"),
  ];
  return `${sections.join("\n\n")}\n`;
}
