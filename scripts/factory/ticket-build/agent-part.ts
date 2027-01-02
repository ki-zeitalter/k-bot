// What the agent stage does only to build a ticket: the prompt, the result file, the agent's commits and
// the checks after the agent.
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { cloneForChecks, runChecks } from "../checks.ts";
import { isRegularFileIn } from "../container-files.ts";
import { parseResult, resultSchema } from "../result.ts";
import { runFiles, type BuildRun, type Run } from "../run-files.ts";
import type { AgentEnd, AgentPart } from "../run-kind.ts";
import { runInSandbox } from "../sandbox.ts";
import { COLLECT_LIMIT_MS } from "../time-limits.ts";

const files = runFiles();

/** Copies the agent's commits out of the container, without running git in its repo outside. */
async function collectCommits(run: Run): Promise<void> {
  const output = join(files.output, "commits.bundle");
  await runInSandbox({
    mount: files.agentDir,
    cwd: files.repo,
    // Creates no file if there are no commits.
    command: [
      "git",
      // On a Mac, the repo does not belong to the user in the container.
      "-c",
      "safe.directory=*",
      "bundle",
      "create",
      "--quiet",
      output,
      `${run.startCommit}..HEAD`,
    ],
    timeLimitMs: COLLECT_LIMIT_MS,
  });
  if (isRegularFileIn(files.agentDir, output))
    copyFileSync(output, files.commits);
}

/** The outcome before the checks, without regard to the asset limit. */
function readOutcome({ work, subAgents }: AgentEnd): BuildRun {
  if (work.outcome !== "finished") return work;
  try {
    const result = parseResult(work.resultFile);
    if (result.outcome === "gave up") return { outcome: "gave up", result };
    if (!existsSync(files.commits))
      return { outcome: "error", reason: "The agent is done without commits." };
    return {
      outcome: "done",
      result,
      ...(subAgents !== undefined && { subAgents }),
    };
  } catch (error) {
    return { outcome: "error", reason: messageOf(error) };
  }
}

/**
 * The outcome of a run whose asset relay refused a request because of the asset limit. The agent went
 * on without it, but its ticket cannot be complete, whatever it says. If something else ended its work,
 * that stays the outcome.
 */
function withAssetLimit(agentRun: BuildRun): BuildRun {
  const { outcome } = agentRun;
  if (outcome === "done" || outcome === "gave up")
    return {
      outcome: "limit reached",
      reason:
        "The asset limit was reached: the asset relay refused a request, and the agent went on without generating more.",
      result: agentRun.result,
    };
  if (outcome === "limit reached" || outcome === "error")
    return {
      ...agentRun,
      reason: `${agentRun.reason} Before that, the asset limit was reached.`,
    };
  return agentRun;
}

async function checkWork(run: Run, agentRun: BuildRun): Promise<BuildRun> {
  if (agentRun.outcome !== "done") return agentRun;
  console.log("Stage: Checks");
  try {
    const failedChecks = await runChecks(run);
    return failedChecks.length > 0
      ? { outcome: "failed checks", failedChecks }
      : agentRun;
  } catch (error) {
    return { outcome: "error", reason: messageOf(error) };
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const ticketBuild: AgentPart<BuildRun> = {
  prompt: new URL("../run-prompt.md", import.meta.url),
  promptValues: ({ startCommit }, { canMakeAssets }) => ({
    parent: files.parent,
    startCommit,
    canOrCannot: canMakeAssets ? "can" : "cannot",
  }),
  resultSchema,
  // The checks must not use a clone that the agent could have changed.
  beforeAgent: cloneForChecks,
  async afterAgent(run, end) {
    await collectCommits(run);
    const agentRun = readOutcome(end);
    return checkWork(
      run,
      end.assetLimitReached ? withAssetLimit(agentRun) : agentRun,
    );
  },
};
