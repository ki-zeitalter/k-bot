// The checks after the agent. They run in the container, on a clone that contains only what the
// agent committed, and without any settings or keys.
import { createGit } from "./git.ts";
import { importCommits } from "./commits.ts";
import { runFiles, type FailedCheck, type Run } from "./run-files.ts";
import { runInSandbox } from "./sandbox.ts";

/**
 * For all checks together. The job ends after 75 minutes and the agent may use 60 of them; publish
 * needs a few for its report.
 */
const TIME_LIMIT_SECONDS = 8 * 60;

type Check = { name: string; command: string[] };

const files = runFiles();

/** The Repowise gates: the same commands as in CI. "Could not evaluate" is an exit code, too. */
function repowiseChecks(run: Run): Check[] {
  const gate = (name: string) => [
    "env",
    "REPOWISE_OFFLINE=1",
    "DO_NOT_TRACK=1",
    "repowise",
    name,
    "check",
    `${run.startCommit}...HEAD`,
  ];
  return [
    { name: "Repowise health", command: gate("health") },
    { name: "Repowise security", command: gate("security") },
  ];
}

/**
 * All checks, in order. A check that runs the agent's code could manipulate those after it, so
 * checks that only read the commits come first.
 */
function listChecks(run: Run): Check[] {
  return [
    ...repowiseChecks(run),
    { name: "Installing the dependencies", command: ["npm", "ci"] },
    { name: "`check:all`", command: ["npm", "run", "check:all"] },
  ];
}

/** Clones the agent's repo for the checks. Call it before the agent can change anything there. */
export function cloneForChecks(): void {
  createGit(files.agentDir)(
    "clone",
    "--quiet",
    // Shared files would let the agent change this clone, too.
    "--no-local",
    "--template=",
    files.repo,
    files.checksRepo,
  );
}

/**
 * Checks the agent's commits and returns the checks that failed. Every check runs, even after a
 * failure, so that the report is complete. Throws if the commits are unusable.
 */
export async function runChecks(run: Run): Promise<FailedCheck[]> {
  const git = createGit(files.checksRepo);
  importCommits(git, run, files.commits, "agent");
  git("checkout", "--quiet", "agent");

  // The variable exists for tests.
  const seconds = Number(
    process.env["FACTORY_CHECKS_TIME_LIMIT_SECONDS"] ?? TIME_LIMIT_SECONDS,
  );
  const deadline = Date.now() + seconds * 1000;
  const failed: FailedCheck[] = [];
  for (const { name, command } of listChecks(run)) {
    const timeLimitMs = deadline - Date.now();
    if (timeLimitMs <= 0) {
      failed.push({ name, problem: "not run because of the time limit" });
      continue;
    }
    console.log(`Check: ${name}`);
    const result = await runInSandbox({
      mount: files.checksRepo,
      cwd: files.checksRepo,
      command,
      timeLimitMs,
    });
    if (result.ended === "at time limit")
      failed.push({ name, problem: "stopped at the time limit" });
    else if (result.exitCode !== 0) failed.push({ name, problem: "failed" });
  }
  return failed;
}
