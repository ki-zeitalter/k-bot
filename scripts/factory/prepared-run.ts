// The end of stage 1, for both ways to start a run: writes the files for the agent stage.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { requireEnv } from "./actions.ts";
import { createGit } from "./git.ts";
import { AUTHOR } from "./identity.ts";
import { runFiles, writeJson, type Run } from "./run-files.ts";
import type { TrustedText } from "./trusted-text.ts";

export const branchOf = (ticket: number) => `factory/${ticket}`;

/** Creates the folder that the container will see. */
function writeAgentFiles(
  run: Run,
  text: TrustedText,
  writeInput: () => void,
): void {
  const files = runFiles();
  mkdirSync(files.input, { recursive: true });
  mkdirSync(files.output);
  writeFileSync(files.ticket, text.ticket);
  if (text.parent) writeFileSync(files.parent, text.parent);
  writeInput();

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
  kind,
  ticket,
  text,
  refusals,
  labels,
  assets,
  writeInput = () => {},
}: Omit<Run, "branch" | "startCommit"> & {
  text: TrustedText;
  /** Writes what the agent gets beside the ticket, if there is anything. */
  writeInput?: () => void;
}): Run {
  const run: Run = {
    kind,
    labels,
    ticket,
    branch: branchOf(ticket),
    startCommit: createGit(requireEnv("GITHUB_WORKSPACE"))("rev-parse", "HEAD"),
    refusals,
    assets,
  };
  if (refusals.length === 0) writeAgentFiles(run, text, writeInput);
  const file = runFiles().run;
  mkdirSync(dirname(file), { recursive: true });
  writeJson(file, run);
  return run;
}
