// The checks after the agent. They run in the container, on a clone that contains only what the
// agent committed, and without any settings or keys.
import { fileURLToPath } from "node:url";
import { createGit } from "./git.ts";
import { importCommits } from "./commits.ts";
import { runFiles, type FailedCheck, type Run } from "./run-files.ts";
import { forLog } from "./log.ts";
import { runInSandbox } from "./sandbox.ts";
import {
  findNewlySkipped,
  readSkippedTests,
  withReports,
} from "./skipped-tests.ts";
import { CHECKS_LIMIT_MS } from "./time-limits.ts";

type Check = { name: string; command: string[] };

const files = runFiles();

const CHECK_ALL = "`check:all`";

/** Repowise health and security, stricter than in CI and always in `main`'s version. */
function repowiseCheck(run: Run): Check {
  const gate = fileURLToPath(new URL("../repowise-gate.ts", import.meta.url));
  return {
    name: "Repowise health and security",
    command: ["node", gate, run.startCommit, "HEAD", "--no-left-out-code"],
  };
}

/** The factory's own check, always in `main`'s version. */
function agentCheck(run: Run): Check {
  const script = fileURLToPath(new URL("agent-check.ts", import.meta.url));
  return {
    name: "Refused changes and new suppressions",
    command: ["node", script, run.startCommit],
  };
}

/**
 * All checks, in order. A check that runs the agent's code could manipulate those after it, so
 * checks that only read the commits come first.
 */
function listChecks(run: Run): Check[] {
  return [
    agentCheck(run),
    repowiseCheck(run),
    { name: "Installing the dependencies", command: ["npm", "ci"] },
    { name: CHECK_ALL, command: withReports(files.checksRepo, "check:all") },
  ];
}

/**
 * Clones the agent's repo twice for the checks: for the agent's commits, and as it is now. Call it
 * before the agent can change anything there.
 */
export function cloneForChecks(): void {
  for (const target of [files.checksRepo, files.startRepo])
    createGit(files.agentDir)(
      "clone",
      "--quiet",
      // Shared files would let the agent change this clone, too.
      "--no-local",
      "--template=",
      files.repo,
      target,
    );
}

/** Runs one command at a time in a clone, all together within the time limit of the checks. */
function createRunner() {
  // The variable exists for tests.
  const seconds = process.env["FACTORY_CHECKS_TIME_LIMIT_SECONDS"];
  const limitMs = seconds ? Number(seconds) * 1000 : CHECKS_LIMIT_MS;
  const deadline = Date.now() + limitMs;
  /** Returns what went wrong, if anything. */
  return async (
    repo: string,
    command: string[],
  ): Promise<FailedCheck["problem"] | undefined> => {
    const timeLimitMs = deadline - Date.now();
    if (timeLimitMs <= 0) return "not run because of the time limit";
    const result = await runInSandbox({
      mount: repo,
      cwd: repo,
      command,
      timeLimitMs,
    });
    if (result.ended === "at time limit") return "stopped at the time limit";
    return result.exitCode === 0 ? undefined : "failed";
  };
}

/**
 * Looks for tests that `check:all` has just skipped. Only if there are any, it runs the tests of the
 * starting commit to see whether they are new.
 */
async function checkSkippedTests(
  run: ReturnType<typeof createRunner>,
): Promise<FailedCheck["problem"] | undefined> {
  try {
    const now = readSkippedTests(files.checksRepo);
    if (now.size === 0) return undefined;
    console.log(
      "There are skipped tests. Running those of the starting commit:",
    );
    const scripts = [...now.keys()];
    let problem = await run(files.startRepo, ["npm", "ci"]);
    for (const script of scripts)
      problem ??= await run(
        files.startRepo,
        withReports(files.startRepo, script),
      );
    if (problem) return problem;
    const names = findNewlySkipped(
      readSkippedTests(files.startRepo, scripts),
      now,
    );
    for (const name of names)
      console.log(forLog(`Newly skipped: ${JSON.stringify(name)}`));
    return names.length > 0 ? "failed" : undefined;
  } catch (error) {
    console.log(
      forLog(`Could not evaluate the skipped tests: ${String(error)}`),
    );
    return "failed";
  }
}

/**
 * Checks the agent's commits and returns the checks that failed. Every check runs, even after a
 * failure, so that the report is complete. Throws if the commits are unusable.
 */
export async function runChecks(run: Run): Promise<FailedCheck[]> {
  const git = createGit(files.checksRepo);
  importCommits(git, run, files.commits, "agent");
  git("checkout", "--quiet", "agent");

  const runCommand = createRunner();
  const failed: FailedCheck[] = [];
  for (const { name, command } of listChecks(run)) {
    console.log(`Check: ${name}`);
    const problem = await runCommand(files.checksRepo, command);
    if (problem) failed.push({ name, problem });
  }
  // Without a complete run there are no complete reports, and nothing is hidden either.
  if (!failed.some(({ name }) => name === CHECK_ALL)) {
    const name = "Skipped tests";
    console.log(`Check: ${name}`);
    const problem = await checkSkippedTests(runCommand);
    if (problem) failed.push({ name, problem });
  }
  return failed;
}
