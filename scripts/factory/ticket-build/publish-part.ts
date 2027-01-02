// What publish does only to build a ticket: it turns the agent's commits into a branch and a PR, or a
// report on the ticket.
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { requireEnv } from "../actions.ts";
import { readCommitChanges } from "../commit-changes.ts";
import {
  findCredentialsInCommits,
  importCommits,
  rewriteCommits,
  type UpdateIds,
} from "../commits.ts";
import { decide, type Situation } from "../decision.ts";
import { createGit, type Git } from "../git.ts";
import { forLog } from "../log.ts";
import type { Outgoing } from "../outgoing.ts";
import { createPatch } from "../patch.ts";
import { describePullRequest } from "../pull-request.ts";
import { findRefusedChanges } from "../refused-changes.ts";
import {
  describeFailedPublishing,
  describeUnsuccessfulRun,
} from "../report.ts";
import {
  PATCH_NAME,
  runFiles,
  readBuildRun,
  type BuildRun,
  type Run,
} from "../run-files.ts";
import type { PublishPart } from "../run-kind.ts";
import { runSource } from "../run-source.ts";

const files = runFiles();

/** The agent's commits as they were, in publish's clone. This branch is never pushed. */
const ORIGINAL = "agent";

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

/** The rewritten commits in publish's clone, up to the last one. */
const endOf = (run: Run) => `refs/heads/${run.branch}`;

type AgentCommits = {
  /** Branches in publish's clone that must be searched for the credential. */
  toSearch: string[];
  /** Missing if there are no usable commits. */
  usable?: { updateIds: UpdateIds };
};

/** Imports the agent's commits and puts them, rewritten, on the ticket's branch. */
function importAgentCommits(git: Git, run: Run): AgentCommits {
  if (!existsSync(files.commits)) return { toSearch: [] };
  try {
    importCommits(git, run, files.commits, ORIGINAL);
    const updateIds = rewriteCommits(git, run, ORIGINAL, run.branch);
    return { toSearch: [ORIGINAL, run.branch], usable: { updateIds } };
  } catch (error) {
    // No reason to fail: the ticket still needs its report.
    console.error(forLog(String(error)));
    // They were imported if only their history is wrong.
    const imported = git("for-each-ref", `refs/heads/${ORIGINAL}`) !== "";
    return { toSearch: imported ? [ORIGINAL] : [] };
  }
}

/** What the agent stage reported, with the ids that its commits have after they were rewritten. */
function updateAgentRun(agentRun: BuildRun, updateIds: UpdateIds): BuildRun {
  const updated: BuildRun = JSON.parse(
    JSON.stringify(agentRun),
    (_, value: unknown) =>
      typeof value === "string" ? updateIds(value) : value,
  );
  return updated;
}

function compose(
  git: Git,
  run: Run,
  situation: Situation,
  transcriptNote: string,
): Outgoing {
  const decision = decide(situation);
  const source = runSource();
  const outgoing: Outgoing = {
    ...(decision.push && { pushFrom: git }),
    attachments: [],
  };
  if (decision.attachPatch)
    // From the ticket's branch, because the original messages could close tickets once applied.
    outgoing.attachments.push({
      name: PATCH_NAME,
      content: createPatch(git, run.startCommit, endOf(run)),
    });
  if (decision.pullRequest)
    outgoing.pullRequest = describePullRequest({
      ticket: run.ticket,
      source,
      transcriptNote,
      result: decision.pullRequest,
      subAgents: decision.subAgents,
      changes: readCommitChanges(git, run.startCommit, endOf(run)),
    });
  if (decision.report)
    outgoing.comment = describeUnsuccessfulRun({
      report: decision.report,
      branch: run.branch,
      pushed: decision.push,
      source,
      transcriptNote,
    });
  return outgoing;
}

export const ticketBuild: PublishPart = {
  async takeWork(run) {
    const agentRun = readBuildRun();
    const git = cloneMain();
    const commits = importAgentCommits(git, run);
    const situation: Situation = {
      agentRun: commits.usable
        ? updateAgentRun(agentRun, commits.usable.updateIds)
        : agentRun,
      hasCommits: commits.usable !== undefined,
      // The agent stage checked this too, but only for finished work.
      refusedChanges: commits.usable
        ? findRefusedChanges(git, run.startCommit, endOf(run))
        : [],
    };
    return {
      found:
        commits.toSearch.length > 0
          ? await findCredentialsInCommits(git, run, commits.toSearch)
          : [],
      compose: (transcriptNote) => compose(git, run, situation, transcriptNote),
    };
  },
  describeFailure: ({ branch }, { pushed }) =>
    describeFailedPublishing({ branch, pushed, source: runSource() }),
};
