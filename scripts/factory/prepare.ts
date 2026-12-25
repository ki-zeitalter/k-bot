// Stage 1: turns the label event into files for the agent, or refuses the ticket. Needs only read
// access to GitHub. Sets the step output `refused` to `true` or `false`.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { readLabelEvent, requireEnv, setOutput } from "./actions.ts";
import { createGit } from "./git.ts";
import { connectToGitHub } from "./github.ts";
import { AUTHOR } from "./identity.ts";
import { runFiles, writeJson, type Run } from "./run-files.ts";
import { findStateRefusals } from "./ticket-state.ts";
import { readTrustedText, type TrustedText } from "./trusted-text.ts";
import { findUntrustedStarter, readTrustedAuthors } from "./trusted-authors.ts";

const files = runFiles();
const { issue } = readLabelEvent();
const checkout = requireEnv("GITHUB_WORKSPACE");
const branch = `factory/${issue.number}`;

/** Creates the folder that the container will see. */
function writeAgentFiles(text: TrustedText, startCommit: string): void {
  mkdirSync(files.input, { recursive: true });
  mkdirSync(files.output);
  writeFileSync(files.ticket, text.ticket);
  if (text.parent) writeFileSync(files.parent, text.parent);

  // A clone has its own configuration, so credentials stored in the checkout's do not get into it.
  createGit(files.agentDir)(
    "clone",
    "--quiet",
    "--no-local",
    "--no-checkout",
    "--template=",
    checkout,
    files.repo,
  );
  const git = createGit(files.repo);
  git("remote", "remove", "origin");
  git("config", "user.name", AUTHOR.name);
  git("config", "user.email", AUTHOR.email);
  git("checkout", "--quiet", "-B", branch, startCommit);
}

const trusted = readTrustedAuthors();
// The trust check has already done this, but "Re-run failed jobs" skips it. Failing here leaves no
// `Run` behind, so publish does not touch the ticket.
const obstacle = findUntrustedStarter(trusted);
if (obstacle) throw new Error(obstacle);

const github = connectToGitHub();
const text = await readTrustedText(github, trusted);
const stateRefusals = await findStateRefusals(github, issue.number, branch);
const run: Run = {
  ticket: issue.number,
  branch,
  startCommit: createGit(checkout)("rev-parse", "HEAD"),
  refusals: [...text.refusals, ...stateRefusals],
};
const refused = run.refusals.length > 0;
if (!refused) writeAgentFiles(text, run.startCommit);

mkdirSync(dirname(files.run), { recursive: true });
writeJson(files.run, run);
setOutput("refused", String(refused));
console.log(
  refused
    ? `Refused ticket #${run.ticket}:\n${run.refusals.join("\n")}`
    : `Prepared ticket #${run.ticket} from commit ${run.startCommit}.`,
);
