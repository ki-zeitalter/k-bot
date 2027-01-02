// Stage 3: publishes the result of a run: a branch and a PR, Architecture Findings, or a report on the
// ticket.
// Starts after the container has stopped, with the App's token. Runs nothing the agent wrote and takes
// nothing from the agent's folder.
import { writeFileSync } from "node:fs";
import { architectureScan } from "./architecture-scan/publish-part.ts";
import { connectToGitHub } from "./github.ts";
import { forLog } from "./log.ts";
import {
  findCredentialsInOutgoing,
  send,
  SendingFailed,
  type Outgoing,
} from "./outgoing.ts";
import { describeBlockedRun, describeRefusal } from "./report.ts";
import { readAgentRun, readRun, runFiles } from "./run-files.ts";
import type { Work } from "./run-kind.ts";
import { runSource } from "./run-source.ts";
import {
  findCredentials,
  requireSecrets,
  warnAboutLeak,
  type Credential,
} from "./secrets.ts";
import { ticketBuild } from "./ticket-build/publish-part.ts";
import { takeTranscript } from "./transcript.ts";

const run = readRun();
const kind = { implement: ticketBuild, scan: architectureScan }[run.kind];
const github = connectToGitHub();

/** The run ends without a trace of the agent's work: no push, no attachment, no text of it. */
function block(found: Credential[]): Outgoing {
  console.log(
    `Blocked: the ${found.join(" and the ")} is in what this run would have published.`,
  );
  warnAboutLeak(found);
  writeFileSync(runFiles().blocked, "");
  return {
    comment: describeBlockedRun(runSource(), run.kind),
    attachments: [],
  };
}

/** Works out everything the run publishes, without publishing any of it. */
function compose(work: Work): Outgoing {
  const transcript = takeTranscript();
  const outgoing = work.compose(transcript.note);
  return {
    ...outgoing,
    attachments: [...transcript.attachments, ...outgoing.attachments],
  };
}

/** What may leave the factory: all of the work, or nothing of it if a credential is in there. */
function composeSafely(work: Work, foundInReport: Credential[]): Outgoing {
  const foundBefore = [...new Set([...foundInReport, ...work.found])];
  if (foundBefore.length > 0) return block(foundBefore);
  const outgoing = compose(work);
  const found = [...new Set(findCredentialsInOutgoing(outgoing))];
  return found.length > 0 ? block(found) : outgoing;
}

async function publish(): Promise<void> {
  if (run.refusals.length > 0) {
    const refusal = {
      reasons: run.refusals,
      source: runSource(),
      kind: run.kind,
    };
    await github.comment(run.ticket, describeRefusal(refusal));
    console.log("Explained the refusal on the ticket.");
    return;
  }

  requireSecrets(run);
  const work = await kind.takeWork(run);
  // Searches the agent's whole report, because the texts made from it may be cut or changed.
  const foundInReport = findCredentials(JSON.stringify(readAgentRun()));
  await send(composeSafely(work, foundInReport), { github, run });
}

/** Tells the ticket that publishing failed. If GitHub refuses even that, the log has both errors. */
async function explainFailure(error: unknown): Promise<void> {
  const sent =
    error instanceof SendingFailed ? error.sent : { pushed: false, filed: [] };
  const text = kind.describeFailure(run, sent);
  try {
    await github.comment(run.ticket, text);
  } catch (commentError) {
    console.error(forLog(String(commentError)));
  }
}

try {
  await publish();
} catch (error) {
  await explainFailure(error);
  throw error;
} finally {
  for (const label of run.labels) await github.removeLabel(run.ticket, label);
}
