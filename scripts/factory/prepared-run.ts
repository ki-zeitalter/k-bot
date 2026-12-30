// The end of stage 1, for both ways to start a run: writes the files for the agent stage.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { requireEnv } from "./actions.ts";
import { namedAssets } from "./assets-line.ts";
import { createGit } from "./git.ts";
import { AUTHOR } from "./identity.ts";
import { runFiles, writeJson, type Run } from "./run-files.ts";
import type { TrustedText } from "./trusted-text.ts";

export const branchOf = (ticket: number) => `factory/${ticket}`;

/** Creates the folder that the container will see. */
function writeAgentFiles(run: Run, text: TrustedText): void {
  const files = runFiles();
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
    requireEnv("GITHUB_WORKSPACE"),
    files.repo,
  );
  const git = createGit(files.repo);
  git("remote", "remove", "origin");
  git("config", "user.name", AUTHOR.name);
  git("config", "user.email", AUTHOR.email);
  git("checkout", "--quiet", "-B", run.branch, run.startCommit);
}

/** Writes the run for the next stages, and the agent's files unless there are refusals. */
export function writeRun({
  ticket,
  text,
  refusals,
  label,
}: Pick<Run, "ticket" | "refusals" | "label"> & { text: TrustedText }): Run {
  const run: Run = {
    ticket,
    branch: branchOf(ticket),
    startCommit: createGit(requireEnv("GITHUB_WORKSPACE"))("rev-parse", "HEAD"),
    refusals,
    assets: namedAssets(text.ticket),
    ...(label && { label }),
  };
  if (refusals.length === 0) writeAgentFiles(run, text);
  const file = runFiles().run;
  mkdirSync(dirname(file), { recursive: true });
  writeJson(file, run);
  return run;
}
