// What publish does only for an Architecture Scan: it decides which findings become tickets, and reports
// on the scan's ticket. The limits are enforced here and not by the agent, which could be manipulated.
import { FINDING_LABEL } from "../actions.ts";
import type { NewTicket, Outgoing } from "../outgoing.ts";
import { readScanRun, type Run } from "../run-files.ts";
import type { PublishPart } from "../run-kind.ts";
import { runSource } from "../run-source.ts";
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
function findObstacle({ strength }: Finding): string | undefined {
  return strength === "Speculative"
    ? "The agent rated it as `Speculative`, and such findings are never filed."
    : undefined;
}

/** Takes the findings in the agent's order. Those with an obstacle use up no place. */
function select({ findings, leftOut }: ScanResult, scan: number): Selection {
  const selection: Selection = { newTickets: [], leftOut: [] };
  for (const finding of findings) {
    const reason =
      findObstacle(finding) ??
      (selection.newTickets.length >= MAX_FINDINGS
        ? `A scan files at most ${MAX_FINDINGS} findings.`
        : undefined);
    if (reason) selection.leftOut.push({ title: finding.title, reason });
    else
      selection.newTickets.push({
        ...describeFinding(finding, { scan, source: runSource() }),
        labels: [FINDING_LABEL, "needs-triage"],
      });
  }
  selection.leftOut.push(...leftOut);
  return selection;
}

function compose(run: Run, transcriptNote: string): Outgoing {
  const scanRun = readScanRun();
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
  const { newTickets, leftOut } = select(scanRun.result, run.ticket);
  return {
    newTickets,
    comment: (filed) =>
      describeScan({ filed, leftOut, source, transcriptNote }),
    closesTicket: true,
    attachments: [],
  };
}

export const architectureScan: PublishPart = {
  takeWork: (run) =>
    Promise.resolve({
      found: [],
      compose: (transcriptNote) => compose(run, transcriptNote),
    }),
  describeFailure: (_run, { filed }) =>
    describeFailedScan({ filed, source: runSource() }),
};
