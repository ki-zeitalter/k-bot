// Stage 2, the run script: runs the agent in the container, then checks the work and decides the
// outcome. Needs no access to GitHub. It runs outside the container and must not run git in the
// agent's repo once the agent has run, because the agent controls its configuration and hooks.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { requireEnv } from "./actions.ts";
import {
  hostsOf,
  secretsOf,
  selectedAgent,
  usesLogin,
  usesRelay,
} from "./agents.ts";
import { startAssetRelay } from "./asset-relay/start.ts";
import { cloneForChecks, runChecks } from "./checks.ts";
import { isRegularFileIn } from "./container-files.ts";
import { LOGIN_VOLUME, NPM_REGISTRY, SCRIPTS_DIR } from "./image.ts";
import { forLog } from "./log.ts";
import { PROGRAM_FOLDERS } from "./login/agy.ts";
import { LOGIN_HOSTS } from "./login/hosts.ts";
import { startRelay, type Relay, type RelayEnd } from "./relay/start.ts";
import { parseResult, resultSchema } from "./result.ts";
import {
  readRun,
  runFiles,
  writeJson,
  type AgentRun,
  type Run,
} from "./run-files.ts";
import { runInSandbox, startInSandbox, type SandboxResult } from "./sandbox.ts";
import { hasValidAssetLimit, requireSecrets } from "./secrets.ts";
import {
  agentTime,
  COLLECT_LIMIT_MS,
  INSTALL_LIMIT_MS,
  type AgentTime,
} from "./time-limits.ts";
import { readTranscript } from "./transcript.ts";

const files = runFiles();
const outputs = {
  result: join(files.output, "result.json"),
  transcript: join(files.output, "transcript.txt"),
  outcome: join(files.output, "outcome.txt"),
  commits: join(files.output, "commits.bundle"),
};

const isAgentFile = (file: string) => isRegularFileIn(files.agentDir, file);

/**
 * Installs `main`'s dependencies for the agent, before it starts and without its settings. Packages
 * can run programs then, so the folders of an agent with a login are read-only here, too.
 */
async function installDependencies(): Promise<boolean> {
  console.log("Step: Installing the dependencies");
  const result = await runInSandbox({
    mount: files.agentDir,
    cwd: files.repo,
    readOnly: readOnlyFolders(),
    command: ["npm", "ci"],
    timeLimitMs: INSTALL_LIMIT_MS,
  });
  return result.ended === "by itself" && result.exitCode === 0;
}

/**
 * The folders in the agent's repo that must stay as they are in `main`, because `agy` would start
 * programs from there as the user with the login. They have to exist for that.
 */
function readOnlyFolders(): string[] {
  if (!usesLogin(selectedAgent())) return [];
  return PROGRAM_FOLDERS.map((name) => {
    const folder = join(files.repo, name);
    mkdirSync(folder, { recursive: true });
    if (!lstatSync(folder).isDirectory())
      throw new Error(`${name} in the agent's repo is not a folder.`);
    return folder;
  });
}

/** The relays that this run uses. */
type Relays = {
  /** Between the agent and its model (ADR 0006). */
  model?: Relay;
  /** Between the agent's commands and fal.ai (ADR 0008). */
  assets?: Relay;
};

/**
 * Starts the agent's adapter, `agents/<name>/adapter.ts`, in the agent's repo in the container.
 *
 * - In: the prompt, which also names the schema of the result file, and the settings that
 *   `agents.ts` lists for the agent, as variables. An agent that uses the relay gets its address as
 *   `--relay http://<address>:<port>`, but neither the model key nor the spend limit. The asset relay
 *   is not the adapter's business: the agent's commands find it, as `sandbox.ts` describes.
 * - Out: local commits on `HEAD`; the result file, which the agent writes; the transcript, written
 *   while the agent works; and the outcome: `done`, `gave up`, `limit reached` (the spend limit or
 *   the quota) or `error`. Between `done` and `gave up`, the result file decides. All of this is
 *   written where the agent could change it, so the texts for GitHub say that the adapter reported it.
 * - It prints neither the transcript nor costs, because its output goes to the public log.
 * - The time limit is enforced here: it ends the adapter without a warning. So does the end of a
 *   relay, without which the agent cannot go on.
 */
async function runAgent(
  run: Run,
  time: AgentTime,
  { model: relay, assets: assetRelay }: Relays,
): Promise<SandboxResult> {
  const agent = selectedAgent();
  const { name, settings } = agent;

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
    scripts: SCRIPTS_DIR,
    minutes: String(Math.max(1, Math.floor(time.limitMs / 60_000))),
    canOrCannot: assetRelay ? "can" : "cannot",
  };
  writeFileSync(
    files.prompt,
    template.replaceAll(/\{\{(\w+)\}\}/g, (placeholder, key: string) => {
      const value = values[key];
      if (!value) throw new Error(`Unknown in the run prompt: ${placeholder}`);
      return value;
    }),
  );
  writeJson(files.resultSchema, resultSchema);

  const container = startInSandbox({
    mount: files.agentDir,
    cwd: files.repo,
    env: [...Object.keys(settings), ...secretsOf(agent)],
    hosts: [...hostsOf(agent), NPM_REGISTRY],
    ...(relay && { relay: relay.address }),
    ...(assetRelay && { assetRelay: assetRelay.address }),
    ...(usesLogin(agent) && {
      readOnly: readOnlyFolders(),
      login: { hosts: LOGIN_HOSTS, volume: LOGIN_VOLUME },
    }),
    timeLimitMs: time.limitMs,
    command: [
      "node",
      fileURLToPath(new URL(`agents/${name}/adapter.ts`, import.meta.url)),
      "--prompt",
      files.prompt,
      "--result",
      outputs.result,
      "--transcript",
      outputs.transcript,
      "--outcome",
      outputs.outcome,
      ...(relay ? ["--relay", relay.url] : []),
    ],
  });
  for (const one of [relay, assetRelay]) void one?.ended.then(container.stop);
  return container.result;
}

/**
 * What it means if the relay did not work to the end. This counts more than anything from the agent's
 * container.
 */
const RELAY_OUTCOMES: Record<Exclude<RelayEnd, "working">, AgentRun> = {
  "limit reached": {
    outcome: "limit reached",
    reason: "The spend limit was reached: the relay refused a model call.",
  },
  "usage missing": {
    outcome: "error",
    reason:
      "The relay ended the run, because the costs of an answer of the model are not known.",
  },
  broken: {
    outcome: "error",
    reason: "The relay broke, through which the agent reaches its model.",
  },
};

type RelayEnds = Record<keyof Relays, RelayEnd>;

/** What the ends of the relays mean for the run, if they decide about it. */
function outcomeOfRelays(ends: RelayEnds): AgentRun | undefined {
  if (ends.model !== "working") return RELAY_OUTCOMES[ends.model];
  // At the asset limit, only the generation of assets ends: see `withAssetLimit`.
  return ends.assets === "broken"
    ? {
        outcome: "error",
        reason:
          "The asset relay broke, through which the agent generates assets.",
      }
    : undefined;
}

/**
 * The outcome of a run whose asset relay refused a request because of the asset limit. The agent went
 * on without it, but its ticket cannot be complete, whatever it says. If something else ended its work,
 * that stays the outcome.
 */
function withAssetLimit(agentRun: AgentRun): AgentRun {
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

/** Starts the relays that the run needs and adds them to `relays`. Returns the problem, if one fails. */
async function startRelays(
  run: Run,
  relays: Relays,
): Promise<string | undefined> {
  let name = "relay";
  try {
    if (usesRelay(selectedAgent()))
      relays.model = await startRelay(files.relay);
    name = "asset relay";
    if (run.assets.length > 0)
      relays.assets = await startAssetRelay(files.assetRelay);
    return undefined;
  } catch (error) {
    console.error(forLog(messageOf(error)));
    return `The ${name} did not start.`;
  }
}

/** Lets the agent work, with the relays beside it that it uses. Returns the outcome so far. */
async function letAgentWork(run: Run): Promise<AgentRun> {
  console.log("Step: Starting the agent");
  const relays: Relays = {};
  const ends: RelayEnds = { model: "working", assets: "working" };
  let ended: SandboxResult["ended"];
  let time: AgentTime | undefined;
  try {
    const problem = await startRelays(run, relays);
    if (problem) return { outcome: "error", reason: problem };
    // Only now, because the start of the relays took time, too.
    time = agentTime();
    if (!time)
      return {
        outcome: "error",
        reason:
          "The job had no time left for the agent, because the steps before it took too long.",
      };
    ({ ended } = await runAgent(run, time, relays));
  } finally {
    if (relays.model) ends.model = await relays.model.stop();
    if (relays.assets) ends.assets = await relays.assets.stop();
  }
  const subAgents = await collectTranscript();
  await collectCommits(run);
  const agentRun = outcomeOfRelays(ends) ?? readOutcome(ended, time);
  if (agentRun.outcome === "done" && subAgents !== undefined)
    agentRun.subAgents = subAgents;
  return ends.assets === "limit reached" ? withAssetLimit(agentRun) : agentRun;
}

/** Copies the agent's commits out of the container, without running git in its repo outside. */
async function collectCommits(run: Run): Promise<void> {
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
      outputs.commits,
      `${run.startCommit}..HEAD`,
    ],
    timeLimitMs: COLLECT_LIMIT_MS,
  });
  if (isAgentFile(outputs.commits))
    copyFileSync(outputs.commits, files.commits);
}

/**
 * Keeps the transcript for publish, which attaches it to the Actions run. Returns how many sub-agents
 * it shows, if it can be read.
 */
async function collectTranscript(): Promise<number | undefined> {
  if (!isAgentFile(outputs.transcript)) return undefined;
  try {
    const agent = requireEnv("FACTORY_AGENT");
    const { text, subAgents } = await readTranscript(agent, outputs.transcript);
    writeFileSync(files.transcript, text);
    return subAgents;
  } catch (error) {
    // Without knowing that the cost figures are gone, it cannot be published. The work still can.
    console.error(forLog(`No transcript: ${messageOf(error)}`));
    return undefined;
  }
}

/** The outcome before the checks. */
function readOutcome(ended: SandboxResult["ended"], time: AgentTime): AgentRun {
  // Whatever the agent has written by then, it was not finished.
  if (ended === "at time limit")
    return {
      outcome: "limit reached",
      reason: time.shortened
        ? "The agent reached its time limit. It got less time than the setting allows, because the job would otherwise have run out of time."
        : "The agent reached its time limit.",
    };
  if (!isAgentFile(outputs.outcome))
    return { outcome: "error", reason: "The agent reported no outcome." };
  const reported = readFileSync(outputs.outcome, "utf8").trim();
  if (reported === "limit reached")
    return {
      outcome: reported,
      reason: usesLogin(selectedAgent())
        ? "The agent's adapter reported that the quota of the Google subscription is used up. It fills up again by itself after some time."
        : "The agent's adapter reported that the spend limit was reached.",
    };
  if (reported !== "done" && reported !== "gave up")
    return {
      outcome: "error",
      reason: "The agent's adapter reported an error.",
    };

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

async function checkWork(run: Run, agentRun: AgentRun): Promise<AgentRun> {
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

async function work(run: Run): Promise<AgentRun> {
  if (!hasValidAssetLimit(run))
    return {
      outcome: "error",
      reason:
        "The asset limit in `FACTORY_ASSET_LIMIT_USD` is not written as docs/software-factory/configuration.md says.",
    };
  if (!(await installDependencies()))
    return {
      outcome: "error",
      reason: "The dependencies could not be installed.",
    };
  return checkWork(run, await letAgentWork(run));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const run = readRun();
if (run.refusals.length > 0) {
  console.log("Prepare refused the ticket, so no agent runs.");
} else {
  console.log("Stage: Agent");
  requireSecrets(run);
  cloneForChecks();
  const agentRun = await work(run);
  writeJson(files.agentRun, agentRun);
  console.log(`Outcome: ${agentRun.outcome}`);
}
