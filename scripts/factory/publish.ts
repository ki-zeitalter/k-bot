// Stage 3: turns the outcome into a branch and a PR. Starts after the container has stopped, with
// the App's token. Runs nothing the agent wrote and takes nothing from the agent's folder.
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { actionsRunUrl, requireEnv, TRIGGER_LABEL } from "./actions.ts";
import { readCommitChanges } from "./commit-changes.ts";
import { createGit } from "./git.ts";
import { connectToGitHub } from "./github.ts";
import { describePullRequest } from "./pull-request.ts";
import { describeRefusal } from "./refusal.ts";
import { readAgentRun, readRun, runFiles, type Run } from "./run-files.ts";

const files = runFiles();
const github = connectToGitHub();

/**
 * Imports the agent's commits into a fresh clone, as the branch `factory/<ticket>`. The clone is
 * bare: without a checkout, files such as `.gitattributes` have no effect.
 */
function importCommits(run: Run) {
  const remote = createGit(requireEnv("GITHUB_WORKSPACE"))(
    "remote",
    "get-url",
    "origin",
  );
  const branch = `factory/${run.ticket}`;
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
  const git = createGit(files.publishRepo, access);
  git("fetch", "--quiet", files.commits, `HEAD:refs/heads/${branch}`);
  // Fails if the agent's branch does not contain the commit it was given.
  git("merge-base", "--is-ancestor", run.startCommit, branch);
  return {
    branch,
    changes: () =>
      readCommitChanges(git, run.startCommit, `refs/heads/${branch}`),
    /** Replaces the branch of an earlier run. */
    push: () =>
      git("push", "--quiet", "--force", "origin", `refs/heads/${branch}`),
  };
}

async function publish(run: Run): Promise<void> {
  if (run.refusals.length > 0) {
    const refusal = { reasons: run.refusals, runUrl: actionsRunUrl() };
    await github.comment(run.ticket, describeRefusal(refusal));
    console.log("Explained the refusal on the ticket.");
    return;
  }

  const agentRun = readAgentRun();
  if (agentRun.outcome !== "done" || !existsSync(files.commits)) {
    console.log(`Nothing published. Outcome: ${agentRun.outcome}`);
    return;
  }

  const commits = importCommits(run);
  const pullRequest = describePullRequest({
    ticket: run.ticket,
    runUrl: actionsRunUrl(),
    result: agentRun.result,
    changes: commits.changes(),
  });
  commits.push();
  const url = await github.openPullRequest({
    ...pullRequest,
    head: commits.branch,
    base: "main",
  });
  console.log(`Opened ${url}`);
}

const run = readRun();
try {
  await publish(run);
} finally {
  await github.removeLabel(run.ticket, TRIGGER_LABEL);
}
