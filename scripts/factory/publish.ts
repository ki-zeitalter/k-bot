// Stage 3: turns the outcome into a branch and a PR, or a report on the ticket. Starts after the
// container has stopped, with the App's token. Runs nothing the agent wrote and takes nothing from
// the agent's folder.
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { requireEnv } from "./actions.ts";
import {
  findCredentialsInCommits,
  importCommits,
  rewriteCommits,
  type UpdateIds,
} from "./commits.ts";
import { decide, type Situation } from "./decision.ts";
import { readCommitChanges } from "./commit-changes.ts";
import { createGit, type Git } from "./git.ts";
import { connectToGitHub } from "./github.ts";
import { forLog } from "./log.ts";
import {
  findCredentialsInOutgoing,
  send,
  SendingFailed,
  type Outgoing,
} from "./outgoing.ts";
import { createPatch } from "./patch.ts";
import { describePullRequest } from "./pull-request.ts";
import { findRefusedChanges } from "./refused-changes.ts";
import {
  describeBlockedRun,
  describeFailedPublishing,
  describeRefusal,
  describeUnsuccessfulRun,
} from "./report.ts";
import {
  PATCH_NAME,
  readAgentRun,
  readRun,
  runFiles,
  type AgentRun,
  type Run,
} from "./run-files.ts";
import { runSource } from "./run-source.ts";
import { findCredentials, requireSecrets, warnAboutLeak } from "./secrets.ts";
import { takeTranscript } from "./transcript.ts";

const files = runFiles();
const github = connectToGitHub();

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
function updateAgentRun(agentRun: AgentRun, updateIds: UpdateIds): AgentRun {
  const updated: AgentRun = JSON.parse(
    JSON.stringify(agentRun),
    (_, value: unknown) =>
      typeof value === "string" ? updateIds(value) : value,
  );
  return updated;
}

/** Works out everything the run publishes, without publishing any of it. */
function compose(git: Git, run: Run, situation: Situation): Outgoing {
  const decision = decide(situation);
  const source = runSource();
  if (decision.blocked) {
    console.log(
      `Blocked: the ${situation.found.join(" and the ")} is in what this run would have published.`,
    );
    warnAboutLeak(situation.found);
    return {
      push: false,
      comment: describeBlockedRun(source),
      attachments: [],
    };
  }

  const transcript = takeTranscript();
  const transcriptNote = transcript.note;
  const outgoing: Outgoing = {
    push: decision.push,
    attachments: [...transcript.attachments],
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

async function publish(run: Run): Promise<void> {
  if (run.refusals.length > 0) {
    const refusal = { reasons: run.refusals, source: runSource() };
    await github.comment(run.ticket, describeRefusal(refusal));
    console.log("Explained the refusal on the ticket.");
    return;
  }

  requireSecrets(run);
  const git = cloneMain();
  const commits = importAgentCommits(git, run);
  const agentRun = readAgentRun();

  const situation: Situation = {
    // Searches the agent's whole report, because the texts made from it may be cut or changed.
    found: [
      ...new Set([
        ...findCredentials(JSON.stringify(agentRun)),
        ...(commits.toSearch.length > 0
          ? await findCredentialsInCommits(git, run, commits.toSearch)
          : []),
      ]),
    ],
    agentRun: commits.usable
      ? updateAgentRun(agentRun, commits.usable.updateIds)
      : agentRun,
    hasCommits: commits.usable !== undefined,
    // The agent stage checked this too, but only for finished work.
    refusedChanges: commits.usable
      ? findRefusedChanges(git, run.startCommit, endOf(run))
      : [],
  };
  let outgoing = compose(git, run, situation);
  const found = [...new Set(findCredentialsInOutgoing(outgoing))];
  if (found.length > 0) outgoing = compose(git, run, { ...situation, found });
  await send(outgoing, { git, github, run });
}

/** Tells the ticket that publishing failed. If GitHub refuses even that, the log has both errors. */
async function explainFailure(run: Run, error: unknown): Promise<void> {
  const text = describeFailedPublishing({
    branch: run.branch,
    pushed: error instanceof SendingFailed && error.pushed,
    source: runSource(),
  });
  try {
    await github.comment(run.ticket, text);
  } catch (commentError) {
    console.error(forLog(String(commentError)));
  }
}

const run = readRun();
try {
  await publish(run);
} catch (error) {
  await explainFailure(run, error);
  throw error;
} finally {
  if (run.label) await github.removeLabel(run.ticket, run.label);
}
