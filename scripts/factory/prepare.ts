// Stage 1: turns the label event into files for the agent, or refuses the ticket. Needs only read
// access to GitHub. Sets the step outputs `refused` and `assets`, whether the run generates any, to
// `true` or `false`.
import { readLabelEvent, setOutput, TRIGGER_LABEL } from "./actions.ts";
import { findAssetRefusalsOnGitHub, namedAssets } from "./assets-line.ts";
import { connectToGitHub } from "./github.ts";
import { branchOf, writeRun } from "./prepared-run.ts";
import { findStateRefusals } from "./ticket-state.ts";
import { approvalByLabel, readTrustedText } from "./trusted-text.ts";
import { findUntrustedStarter, readTrustedAuthors } from "./trusted-authors.ts";

const { issue } = readLabelEvent();
const trusted = readTrustedAuthors();
// The trust check has already done this, but "Re-run failed jobs" skips it. Failing here leaves no
// `Run` behind, so publish does not touch the ticket.
const obstacle = findUntrustedStarter(trusted);
if (obstacle) throw new Error(obstacle);

const github = connectToGitHub();
const text = await readTrustedText(github, trusted, approvalByLabel(github));
const stateRefusals = await findStateRefusals(
  github,
  issue.number,
  branchOf(issue.number),
  TRIGGER_LABEL,
);
const run = writeRun({
  kind: "implement",
  ticket: issue.number,
  text,
  refusals: [
    ...text.refusals,
    ...findAssetRefusalsOnGitHub(text.ticket),
    ...stateRefusals,
  ],
  labels: [TRIGGER_LABEL],
  assets: namedAssets(text.ticket),
});
const refused = run.refusals.length > 0;
setOutput("refused", String(refused));
setOutput("assets", String(!refused && run.assets.length > 0));
console.log(
  refused
    ? `Refused ticket #${run.ticket}:\n${run.refusals.join("\n")}`
    : `Prepared ticket #${run.ticket} from commit ${run.startCommit}.`,
);
