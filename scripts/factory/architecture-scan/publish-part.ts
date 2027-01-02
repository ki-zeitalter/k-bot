// What publish does only for an Architecture Scan: it decides which findings become tickets, and reports
// on the scan's ticket. The limits are enforced here and not by the agent, which could be manipulated.
import { FINDING_LABEL, INTERACTIVE_LABEL } from "../actions.ts";
import { connectToGitHub } from "../github.ts";
import type { NewTicket, Outgoing } from "../outgoing.ts";
import { readScanRun, type Run, type ScanRun } from "../run-files.ts";
import type { PublishPart } from "../run-kind.ts";
import { runSource } from "../run-source.ts";
import { findProtectedFiles, findTextObstacle } from "./buildable.ts";
import {
  countOpen,
  findRepeat,
  keepRejected,
  MAX_OPEN_FINDINGS,
  readFindingStates,
  type FindingStates,
} from "./known-tickets.ts";
import {
  describeFailedScan,
  describeFinding,
  describeScan,
  describeStoppedScan,
  type LeftOut,
} from "./report.ts";
import type { Finding, ScanResult } from "./result.ts";

const MAX_FINDINGS = 3;

type Selection = { newTickets: NewTicket[]; leftOut: LeftOut[] };

/** Why a finding does not become a ticket, whatever there is room for; one full sentence. */
function findObstacle(
  { strength }: Finding,
  ticket: { title: string; body: string },
): string | undefined {
  return strength === "Speculative"
    ? "The agent rated it as `Speculative`, and such findings are never filed."
    : findTextObstacle(ticket);
}

/** Why no more findings become tickets, if one of the limits is reached. */
function findLimit(filed: number, open: number): string | undefined {
  if (filed >= MAX_FINDINGS)
    return `An Architecture Scan files at most ${MAX_FINDINGS} findings.`;
  if (open + filed >= MAX_OPEN_FINDINGS)
    return `There may be at most ${MAX_OPEN_FINDINGS} Architecture Findings open at the same time.`;
  return undefined;
}

/** Takes the findings in the agent's order. Those with an obstacle use up no place. */
function select(
  { findings, leftOut }: ScanResult,
  { scan, states }: { scan: number; states: FindingStates },
): Selection {
  const open = countOpen(states);
  const selection: Selection = { newTickets: [], leftOut: [] };
  for (const finding of findings) {
    const protectedFiles = findProtectedFiles(finding);
    const isInteractive =
      protectedFiles.length > 0 || finding.interactiveOnly.length > 0;
    const ticket = describeFinding(finding, {
      scan,
      source: runSource(),
      protectedFiles,
    });
    const reason =
      findObstacle(finding, ticket) ??
      findRepeat(finding, states) ??
      findLimit(selection.newTickets.length, open);
    if (reason) selection.leftOut.push({ title: finding.title, reason });
    else
      selection.newTickets.push({
        ...ticket,
        labels: [
          FINDING_LABEL,
          "needs-triage",
          ...(isInteractive ? [INTERACTIVE_LABEL] : []),
        ],
      });
  }
  selection.leftOut.push(...leftOut);
  return selection;
}

function compose(
  run: Run,
  scanRun: ScanRun,
  states: FindingStates,
  transcriptNote: string,
): Outgoing {
  const source = runSource();
  if (scanRun.outcome !== "scanned")
    return {
      comment: describeStoppedScan({
        stopped: scanRun,
        source,
        transcriptNote,
      }),
      attachments: [],
    };
  const { newTickets, leftOut } = select(scanRun.result, {
    scan: run.ticket,
    states,
  });
  const adrSuggestions = keepRejected(scanRun.result.adrSuggestions, states);
  return {
    newTickets,
    comment: (filed) =>
      describeScan({ filed, leftOut, adrSuggestions, source, transcriptNote }),
    closesTicket: true,
    attachments: [],
  };
}

export const architectureScan: PublishPart = {
  async takeWork(run) {
    const scanRun = readScanRun();
    // Again, because others may have been filed or reopened while the agent worked.
    const states: FindingStates =
      scanRun.outcome === "scanned"
        ? await readFindingStates(connectToGitHub())
        : new Map();
    return {
      found: [],
      compose: (transcriptNote) =>
        compose(run, scanRun, states, transcriptNote),
    };
  },
  describeFailure: (_run, { filed }) =>
    describeFailedScan({ filed, source: runSource() }),
};
