// Stage 2, the run script: runs the agent in the container, then checks the work and decides the
// outcome. Needs no access to GitHub. It runs outside the container and must not run git in the
// agent's repo once the agent has run, because the agent controls its configuration and hooks.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { requireEnv } from "./actions.ts";
import { cloneForChecks, runChecks } from "./checks.ts";
import { forLog } from "./log.ts";
import { parseResult, resultSchema } from "./result.ts";
import {
  readRun,
  runFiles,
  writeJson,
  type AgentRun,
  type Run,
} from "./run-files.ts";
import { runInSandbox } from "./sandbox.ts";
import { requireSecrets } from "./secrets.ts";
import { readTranscript } from "./transcript.ts";

/** The agents that FACTORY_AGENT can name, and the settings each adapter gets. */
const AGENT_SETTINGS = new Map([["fake", ["FACTORY_FAKE_SCENARIO"]]]);

const INSTALL_LIMIT_MS = 3 * 60_000;

/** Git's configuration in the agent's repo could make it hang. */
const COLLECT_LIMIT_MS = 2 * 60_000;

const files = runFiles();
const outputs = {
  result: join(files.output, "result.json"),
  transcript: join(files.output, "transcript.txt"),
  outcome: join(files.output, "outcome.txt"),
  commits: join(files.output, "commits.bundle"),
};

/**
 * Checks that a file from the container is a regular file in its place. A link could make a later
 * step read a file from outside the container.
 */
function isAgentFile(file: string): boolean {
  return (
    existsSync(file) &&
    lstatSync(file).isFile() &&
    realpathSync(file) ===
      join(realpathSync(files.agentDir), "output", basename(file))
  );
}

/** Installs `main`'s dependencies for the agent, before it starts and without its settings. */
async function installDependencies(): Promise<boolean> {
  const result = await runInSandbox({
    mount: files.agentDir,
    cwd: files.repo,
    command: ["npm", "ci"],
    timeLimitMs: INSTALL_LIMIT_MS,
  });
  return result.ended === "by itself" && result.exitCode === 0;
}

async function runAgent(run: Run): Promise<void> {
  const agent = requireEnv("FACTORY_AGENT");
  const settings = AGENT_SETTINGS.get(agent);
  if (!settings) throw new Error(`FACTORY_AGENT names no agent: ${agent}`);

  const template = readFileSync(
    new URL("run-prompt.md", import.meta.url),
    "utf8",
  );
  const values: Record<string, string> = {
    ticket: files.ticket,
    parent: files.parent,
    repo: files.repo,
    startCommit: run.startCommit,
    result: outputs.result,
    resultSchema: files.resultSchema,
  };
  writeFileSync(
    files.prompt,
    template.replaceAll(/\{\{(\w+)\}\}/g, (placeholder, name: string) => {
      const value = values[name];
      if (!value) throw new Error(`Unknown in the run prompt: ${placeholder}`);
      return value;
    }),
  );
  writeJson(files.resultSchema, resultSchema);

  await runInSandbox({
    mount: files.agentDir,
    cwd: files.repo,
    env: settings,
    command: [
      "node",
      fileURLToPath(new URL(`agents/${agent}/adapter.ts`, import.meta.url)),
      "--prompt",
      files.prompt,
      "--result-schema",
      files.resultSchema,
      "--result",
      outputs.result,
      "--transcript",
      outputs.transcript,
      "--outcome",
      outputs.outcome,
    ],
  });
}

/** Copies the agent's commits out of the container, without running git in its repo outside. */
async function collectCommits(run: Run): Promise<void> {
  await runInSandbox({
    mount: files.agentDir,
    cwd: files.repo,
    // Creates no file if there are no commits.
    command: [
      "git",
      "bundle",
      "create",
      "--quiet",
      outputs.commits,
      `${run.startCommit}..HEAD`,
    ],
    timeLimitMs: COLLECT_LIMIT_MS,
  });
  if (isAgentFile(outputs.commits))
    copyFileSync(outputs.commits, files.commits);
}

/** Keeps the transcript for publish, which attaches it to the Actions run. */
async function collectTranscript(): Promise<void> {
  if (!isAgentFile(outputs.transcript)) return;
  try {
    const agent = requireEnv("FACTORY_AGENT");
    writeFileSync(
      files.transcript,
      await readTranscript(agent, outputs.transcript),
    );
  } catch (error) {
    // Without knowing that the cost figures are gone, it cannot be published. The work still can.
    console.error(forLog(`No transcript: ${messageOf(error)}`));
  }
}

/** The outcome before the checks. */
function readOutcome(): AgentRun {
  if (!isAgentFile(outputs.outcome))
    return { outcome: "error", reason: "The agent reported no outcome." };
  const reported = readFileSync(outputs.outcome, "utf8").trim();
  if (reported === "limit reached")
    return { outcome: reported, reason: "The agent reached a limit." };
  if (reported !== "done" && reported !== "gave up")
    return { outcome: "error", reason: "The agent ended with an error." };

  if (!isAgentFile(outputs.result))
    return { outcome: "error", reason: "The agent wrote no result file." };
  try {
    const result = parseResult(readFileSync(outputs.result, "utf8"));
    if (result.outcome === "gave up") return { outcome: "gave up", result };
    if (!existsSync(files.commits))
      return { outcome: "error", reason: "The agent is done without commits." };
    return { outcome: "done", result };
  } catch (error) {
    return { outcome: "error", reason: messageOf(error) };
  }
}

async function decideOutcome(run: Run): Promise<AgentRun> {
  const agentRun = readOutcome();
  if (agentRun.outcome !== "done") return agentRun;
  try {
    const failedChecks = await runChecks(run);
    return failedChecks.length > 0
      ? { outcome: "failed checks", failedChecks }
      : agentRun;
  } catch (error) {
    return { outcome: "error", reason: messageOf(error) };
  }
}

async function work(run: Run): Promise<AgentRun> {
  if (!(await installDependencies()))
    return {
      outcome: "error",
      reason: "The dependencies could not be installed.",
    };
  await runAgent(run);
  await collectTranscript();
  await collectCommits(run);
  return decideOutcome(run);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const run = readRun();
if (run.refusals.length > 0) {
  console.log("Prepare refused the ticket, so no agent runs.");
} else {
  requireSecrets();
  cloneForChecks();
  const agentRun = await work(run);
  writeJson(files.agentRun, agentRun);
  console.log(`Outcome: ${agentRun.outcome}`);
}
