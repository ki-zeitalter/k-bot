// Stage 3: turns the outcome into a branch and a PR, or a report on the ticket. Starts after the
// container has stopped, with the App's token. Runs nothing the agent wrote and takes nothing from
// the agent's folder.
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { actionsRunUrl, requireEnv, TRIGGER_LABEL } from "./actions.ts";
import { importCommits } from "./commits.ts";
import { decide } from "./decision.ts";
import { readCommitChanges } from "./commit-changes.ts";
import { createGit } from "./git.ts";
import { connectToGitHub } from "./github.ts";
import { writePatch } from "./patch.ts";
import { describePullRequest } from "./pull-request.ts";
import { findRefusedChanges } from "./refused-changes.ts";
import { describeRefusal } from "./refusal.ts";
import { describeUnsuccessfulRun } from "./report.ts";
import { readAgentRun, readRun, runFiles, type Run } from "./run-files.ts";

const files = runFiles();
const github = connectToGitHub();

/**
 * A fresh clone of `main`, for the agent's commits. It is bare: without a checkout, files such as
 * `.gitattributes` have no effect.
 */
function cloneMain() {
  const remote = createGit(requireEnv("GITHUB_WORKSPACE"))(
    "remote",
    "get-url",
    "origin",
  );
  const access = {
    url: requireEnv("GITHUB_SERVER_URL"),
    token: requireEnv("GITHUB_TOKEN"),
  };
  createGit(dirname(files.publishRepo), access)(
    "clone",
    "--quiet",
    "--bare",
    "--single-branch",
    "--branch",
    "main",
    "--template=",
    remote,
    files.publishRepo,
  );
  return createGit(files.publishRepo, access);
}

/** Returns whether there are usable commits, now on the branch in publish's clone. */
function importAgentCommits(
  git: ReturnType<typeof createGit>,
  run: Run,
  branch: string,
): boolean {
  if (!existsSync(files.commits)) return false;
  try {
    importCommits(git, run, files.commits, branch);
    return true;
  } catch (error) {
    // No reason to fail: the ticket still needs its report.
    console.error(error);
    return false;
  }
}

async function publish(run: Run): Promise<void> {
  if (run.refusals.length > 0) {
    const refusal = { reasons: run.refusals, runUrl: actionsRunUrl() };
    await github.comment(run.ticket, describeRefusal(refusal));
    console.log("Explained the refusal on the ticket.");
    return;
  }

  const branch = `factory/${run.ticket}`;
  const git = cloneMain();
  const hasCommits = importAgentCommits(git, run, branch);

  // The agent stage checked this too, but only for finished work.
  const refusedChanges = hasCommits
    ? findRefusedChanges(git, run.startCommit, `refs/heads/${branch}`)
    : [];
  const decision = decide({
    agentRun: readAgentRun(),
    hasCommits,
    refusedChanges,
  });
  if (decision.attachPatch) {
    mkdirSync(files.attachments, { recursive: true });
    writePatch(git, run.startCommit, `refs/heads/${branch}`, files.patch);
  }
  // Before the push, so that a failure here pushes nothing.
  const pullRequest =
    decision.pullRequest &&
    describePullRequest({
      ticket: run.ticket,
      runUrl: actionsRunUrl(),
      result: decision.pullRequest,
      changes: readCommitChanges(git, run.startCommit, `refs/heads/${branch}`),
    });
  // Replaces the branch of an earlier run.
  if (decision.push)
    git("push", "--quiet", "--force", "origin", `refs/heads/${branch}`);
  if (pullRequest) {
    const url = await github.openPullRequest({
      ...pullRequest,
      head: branch,
      base: "main",
    });
    console.log(`Opened ${url}`);
  }
  if (decision.report) {
    await github.comment(
      run.ticket,
      describeUnsuccessfulRun({
        report: decision.report,
        branch,
        pushed: decision.push,
        runUrl: actionsRunUrl(),
      }),
    );
    console.log(`Opened no PR. Outcome: ${decision.report.outcome}`);
  }
}

const run = readRun();
try {
  await publish(run);
} finally {
  await github.removeLabel(run.ticket, TRIGGER_LABEL);
}
