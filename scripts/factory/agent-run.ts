// Stage 2, the run script: runs the agent in the container, then lets the kind of run check the work
// and decide the outcome. Needs no access to GitHub. It runs outside the container and must not run git
// in the agent's repo once the agent has run, because the agent controls its configuration and hooks.
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { architectureScan } from "./architecture-scan/agent-part.ts";
import { startAssetRelay } from "./asset-relay/start.ts";
import { isRegularFileIn } from "./container-files.ts";
import { LOGIN_VOLUME, NPM_REGISTRY, SCRIPTS_DIR } from "./image.ts";
import { forLog } from "./log.ts";
import { PROGRAM_FOLDERS } from "./login/agy.ts";
import { LOGIN_HOSTS } from "./login/hosts.ts";
import { startRelay, type Relay, type RelayEnd } from "./relay/start.ts";
import {
  readRun,
  runFiles,
  writeJson,
  type AgentRun,
  type Run,
  type Stopped,
} from "./run-files.ts";
import type { AgentEnd } from "./run-kind.ts";
import { runInSandbox, startInSandbox, type SandboxResult } from "./sandbox.ts";
import { hasValidAssetLimit, requireSecrets } from "./secrets.ts";
import { agentTime, INSTALL_LIMIT_MS, type AgentTime } from "./time-limits.ts";
import { ticketBuild } from "./ticket-build/agent-part.ts";
import { readTranscript } from "./transcript.ts";

const kind = { implement: ticketBuild, scan: architectureScan }[readRun().kind];
const files = runFiles();
const outputs = {
  result: join(files.output, "result.json"),
  transcript: join(files.output, "transcript.txt"),
  outcome: join(files.output, "outcome.txt"),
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

  const template = readFileSync(kind.prompt, "utf8");
  const values: Record<string, string> = {
    ticket: files.ticket,
    repo: files.repo,
    result: outputs.result,
    resultSchema: files.resultSchema,
    scripts: SCRIPTS_DIR,
    minutes: String(Math.max(1, Math.floor(time.limitMs / 60_000))),
    ...kind.promptValues(run, { canMakeAssets: assetRelay !== undefined }),
  };
  writeFileSync(
    files.prompt,
    template.replaceAll(/\{\{(\w+)\}\}/g, (placeholder, key: string) => {
      const value = values[key];
      if (!value) throw new Error(`Unknown in the run prompt: ${placeholder}`);
      return value;
    }),
  );
  writeJson(files.resultSchema, kind.resultSchema);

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
const RELAY_OUTCOMES: Record<Exclude<RelayEnd, "working">, Stopped> = {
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
function outcomeOfRelays(ends: RelayEnds): Stopped | undefined {
  if (ends.model !== "working") return RELAY_OUTCOMES[ends.model];
  // At the asset limit, only the generation of assets ends. The kind decides what that means.
  return ends.assets === "broken"
    ? {
        outcome: "error",
        reason:
          "The asset relay broke, through which the agent generates assets.",
      }
    : undefined;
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

/**
 * Lets the agent work, with the relays beside it that it uses. Returns why it did not start, or how it
 * ended.
 */
async function letAgentWork(run: Run): Promise<Stopped | AgentEnd> {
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
  return {
    work: outcomeOfRelays(ends) ?? readOutcome(ended, time),
    subAgents,
    assetLimitReached: ends.assets === "limit reached",
  };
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

/** Why the agent was stopped, or its result file. */
function readOutcome(
  ended: SandboxResult["ended"],
  time: AgentTime,
): AgentEnd["work"] {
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
    return {
      outcome: "finished",
      resultFile: readFileSync(outputs.result, "utf8"),
    };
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
  const end = await letAgentWork(run);
  return "work" in end ? kind.afterAgent(run, end) : end;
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
  kind.beforeAgent();
  const agentRun = await work(run);
  writeJson(files.agentRun, agentRun);
  console.log(`Outcome: ${agentRun.outcome}`);
}
