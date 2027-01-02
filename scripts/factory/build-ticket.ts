// Builds a ticket on the code owner's Mac with their Google subscription (ADR 0007), or runs an
// Architecture Scan for it if its label says so:
//
//   node scripts/factory/build-ticket.ts <ticket number> [--by-label]
//
// Does what the workflow does for its label, in the same three stages. The code owner approves the text
// of the ticket by confirming what is shown here or, with `--by-label`, by one of the
// MAC_LABELS. The second way asks nothing and is for watch-tickets.ts. Only it can start a scan.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import {
  findScanRefusals,
  readKnownTickets,
} from "./architecture-scan/known-tickets.ts";
import { findAssetRefusals, namedAssets } from "./assets-line.ts";
import { readAssetSecrets, type AssetSecrets } from "./fal-key.ts";
import { createGit } from "./git.ts";
import { createAppToken } from "./github-app.ts";
import type { GitHub } from "./github.ts";
import { CONTAINER_LABEL, ENGINE } from "./image.ts";
import { LEAK_MARKER, MAC_HOME, takeLock } from "./mac-lock.ts";
import {
  connectAsApp,
  LOCAL_REPO,
  MAC_LABELS,
  REMOTE,
  setVariables,
  usesImage,
} from "./mac.ts";
import { branchOf, writeRun } from "./prepared-run.ts";
import { describeBrokenRun } from "./report.ts";
import { readAgentRun, runFiles, type Run, type RunKind } from "./run-files.ts";
import { createRunLog, RUNS, type RunLog } from "./run-log.ts";
import { runSource } from "./run-source.ts";
import { findStateRefusals } from "./ticket-state.ts";
import { STAGE_LIMIT_MS } from "./time-limits.ts";
import { readTrustedAuthors } from "./trusted-authors.ts";
import {
  approvalByMacLabel,
  labelTime,
  readTrustedText,
  type TrustedText,
} from "./trusted-text.ts";

/** Something the code owner has to know or solve; there is no point in a stack trace. */
class Stop extends Error {}

/** How the code owner approved the ticket. */
type Start = { ticket: number; byLabel: boolean };

function readStart(): Start {
  const [number, option, ...others] = process.argv.slice(2);
  if (
    !/^[1-9]\d*$/.test(number ?? "") ||
    ![undefined, "--by-label"].includes(option) ||
    others.length > 0
  )
    throw new Stop("Usage: build-ticket.ts <ticket number> [--by-label]");
  return { ticket: Number(number), byLabel: option !== undefined };
}

const connectForReading = () =>
  connectAsApp({ issues: "read", pull_requests: "read" });

/** A new clone of `main`, from which the agent starts, too. */
function cloneMain(folder: string): void {
  const checkout = join(folder, "checkout");
  createGit(folder)(
    "clone",
    "--quiet",
    "--branch",
    "main",
    "--template=",
    REMOTE,
    checkout,
  );
  process.env["GITHUB_WORKSPACE"] = checkout;

  const main = createGit(checkout);
  const local = createGit(LOCAL_REPO);
  // The lockfile decides which browser the image has.
  for (const path of ["scripts", ".devcontainer", "package-lock.json"]) {
    const treeOf = (git: typeof main) =>
      git("ls-tree", "HEAD", "--", path) || "missing";
    if (
      treeOf(main) !== treeOf(local) ||
      local("status", "--porcelain", "--", path) !== ""
    )
      throw new Stop(
        `Your ${path} differs from main on GitHub. Check out main, update it, and try again.`,
      );
  }
}

type ShownTicket = { text: TrustedText; refusals: string[] };

const findObstacles = (github: GitHub, ticket: number, label?: string) =>
  findStateRefusals(github, ticket, branchOf(ticket), label);

function stopIfRefused(refusals: string[]): void {
  if (refusals.length > 0)
    throw new Stop(
      `The factory refuses this ticket:\n\n${refusals.map((reason) => `- ${reason}`).join("\n")}`,
    );
}

/** Why the text cannot be built, and why it cannot be built now. */
function findRefusals(text: TrustedText, obstacles: string[]): string[] {
  const refusals = [
    ...text.refusals,
    ...findAssetRefusals(text.ticket),
    ...obstacles,
  ];
  if (namedAssets(text.ticket).length > 0)
    try {
      readAssetSecrets();
    } catch (error) {
      // Not left waiting with its label: that would hold up all tickets after it.
      refusals.push(error instanceof Error ? error.message : String(error));
    }
  return refusals;
}

async function readTicket(
  github: GitHub,
  number: number,
): Promise<ShownTicket> {
  // First, so that everything that changes from now on counts as changed later.
  const now = await github.now();
  const { title, body, createdAt, lastEditedAt } = await github.ticket(number);
  runLog?.setTitle(title);
  const text = await readTrustedText(github, readTrustedAuthors(), {
    issue: { number, title, body },
    findTime: () => Promise.resolve(now),
    name: "this run started",
    unapprovedChange: "while this run started",
    acceptsFindings: true,
  });
  const refusals = findRefusals(text, await findObstacles(github, number));
  const renames = (await github.events(number)).filter(
    ({ type }) => type === "RenamedTitleEvent",
  );
  // GitHub gives all times in the same form, so the last one in the alphabet is the latest.
  const lastEdit = [
    lastEditedAt ?? createdAt,
    ...renames.map((event) => event.createdAt),
  ]
    .toSorted()
    .at(-1);
  console.log(`Ticket #${number}, last edited ${lastEdit}:\n`);
  return { text, refusals };
}

/** For the terminal, which would follow control characters. */
const forTerminal = (text: string) =>
  stripVTControlCharacters(text).replaceAll(/[^\P{Cc}\n\t]/gu, "");

async function isConfirmed({ text }: ShownTicket): Promise<boolean> {
  console.log(forTerminal(text.ticket));
  if (text.parent)
    console.log(`\n--- The parent ticket ---\n\n${forTerminal(text.parent)}`);
  const assets = namedAssets(text.ticket);
  if (assets.length > 0)
    console.log(
      `\nThis run may spend money on assets, up to the asset limit. The ticket names: ${assets.join(", ")}`,
    );
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const closed = new Promise<string>((resolve) => {
    terminal.once("close", () => resolve(""));
  });
  const answer = await Promise.race([
    terminal.question("\nBuild exactly this text? [y/N] "),
    closed,
  ]);
  terminal.close();
  return /^y(es)?$/i.test(answer.trim());
}

let isCancelled = false;

/** Whether the agent has started. */
let hasStarted = false;

/** Of the run that this program works on, from the time it has a folder. */
let runLog: RunLog | undefined;

/** Shows what comes next, and divides the log of the run. */
function announce(kind: "Stage" | "Step", name: string): void {
  runLog?.say(`${kind}: ${name}`);
}

/** How long to wait for the rest of the output once a script has ended. */
const OUTPUT_LIMIT_MS = 5000;

/** Runs a script of the factory. Returns whether it succeeded. */
async function runStage(
  script: string,
  options: {
    args?: string[];
    variables?: Record<string, string>;
    timeLimitMs?: number;
  } = {},
): Promise<boolean> {
  if (isCancelled) return false;
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL(script, import.meta.url)), ...(options.args ?? [])],
    {
      env: { ...process.env, ...options.variables },
      stdio: ["ignore", "pipe", "pipe"],
      ...(options.timeLimitMs && {
        timeout: options.timeLimitMs,
        killSignal: "SIGKILL",
      }),
    },
  );
  runLog?.copy(child.stdout, process.stdout);
  runLog?.copy(child.stderr, process.stderr);
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", () => {
      // A program that outlived the script could keep the output open.
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, OUTPUT_LIMIT_MS).unref();
    });
    child.on("close", (status) => resolve(status === 0));
  });
}

/** Removes containers that are still there. Nothing may be published while an agent could work. */
function removeContainers(): void {
  if (!usesImage) return;
  const list = () => {
    const { status, stdout } = spawnSync(
      ENGINE,
      ["ps", "--all", "--quiet", "--filter", `label=${CONTAINER_LABEL}`],
      { encoding: "utf8" },
    );
    if (status !== 0) throw new Stop(`${ENGINE} does not answer.`);
    return stdout.split("\n").filter(Boolean);
  };
  const left = list();
  if (left.length > 0)
    spawnSync(ENGINE, ["rm", "--force", ...left], { stdio: "ignore" });
  if (list().length > 0)
    throw new Stop(
      "A container of the factory cannot be stopped. Nothing is published.",
    );
}

/**
 * The agent stage. If the agent fails, publish reports that; if it cannot start, nobody needs to know.
 */
async function letAgentWork(
  folder: string,
  secrets: Partial<AssetSecrets>,
  onStart: () => void,
): Promise<void> {
  if (usesImage) {
    announce("Step", "Building the image");
    let isReady = await runStage("build-image.ts");
    if (isReady) {
      announce("Step", "Checking the image");
      isReady = await runStage("check-image.ts", {
        variables: { RUNNER_TEMP: folder },
      });
    }
    if (isReady) {
      announce("Step", "Checking the Google login and the quota");
      isReady = await runStage("google-login.ts", { args: ["check"] });
    }
    if (!isReady)
      throw new Stop("The agent did not start. The reason is above.");
  }
  onStart();
  await runStage("agent-run.ts", {
    variables: {
      ...secrets,
      FACTORY_DEADLINE: String(
        Math.floor((Date.now() + STAGE_LIMIT_MS) / 1000),
      ),
    },
    timeLimitMs: STAGE_LIMIT_MS,
  });
}

function keepAwake(): void {
  // Ends with this program.
  spawn("caffeinate", ["-i", "-w", String(process.pid)], {
    stdio: "ignore",
    detached: true,
  })
    .on("error", () => console.log("This computer could fall asleep."))
    .unref();
}

/** Creates the folder of this run, with a clone of `main`. */
function createFolder(ticket: number, kind: RunKind): string {
  const time = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const folder = join(RUNS, `${ticket}-${time}`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  runLog = createRunLog(folder, ticket, kind);
  announce("Stage", "Prepare");
  announce("Step", "Reading the ticket");
  process.env["FACTORY_RUN_DIR"] = join(folder, "run");
  cloneMain(folder);
  return folder;
}

/** Lets the code owner read the ticket and confirm it. */
async function prepareByConfirmation(ticket: number): Promise<Run> {
  const shown = await readTicket(await connectForReading(), ticket);
  stopIfRefused(shown.refusals);
  if (!(await isConfirmed(shown))) throw new Stop("Nothing was started.");
  // Again and with a new token, because the question may have waited for hours.
  stopIfRefused(await findObstacles(await connectForReading(), ticket));
  return writeRun({
    kind: "implement",
    ticket,
    text: shown.text,
    refusals: [],
    labels: [],
  });
}

/** The labels of a ticket that start a run here. The first one counts, and any other is a refusal. */
type MacStart = { label: string; kind: RunKind; labels: string[] };

async function findMacStart(
  github: GitHub,
  ticket: number,
): Promise<MacStart | undefined> {
  const ofTicket = await github.labels(ticket);
  const labels = [...MAC_LABELS.keys()].filter((name) =>
    ofTicket.includes(name),
  );
  const [label = ""] = labels;
  const kind = MAC_LABELS.get(label);
  return kind && { label, kind, labels };
}

/** Refusals are for the ticket, because nobody watches the terminal. */
async function prepareByLabel(
  github: GitHub,
  number: number,
  { label, kind, labels }: MacStart,
): Promise<Run> {
  const trusted = readTrustedAuthors();
  const ticket = await github.ticket(number);
  runLog?.setTitle(ticket.title);
  const approval = approvalByMacLabel(number, ticket, trusted, {
    name: label,
    acceptsFindings: kind === "implement",
  });
  const text = await readTrustedText(github, trusted, approval);
  const obstacles = await findObstacles(github, number, label);
  const refusals =
    // A scan makes no assets, whatever its ticket says.
    kind === "scan"
      ? [...text.refusals, ...obstacles, ...(await findScanRefusals(github))]
      : findRefusals(text, obstacles);
  const known =
    kind === "scan" && refusals.length === 0
      ? await readKnownTickets(github, trusted)
      : undefined;
  return writeRun({ kind, ticket: number, text, refusals, labels, known });
}

/** Remembers for which label the agent has started, so that no label can start it twice. */
function rememberStart(ticket: number, time: string) {
  const file = join(MAC_HOME, "started", String(ticket));
  return {
    wasStarted: existsSync(file) && readFileSync(file, "utf8") === time,
    onStart: (): void => {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, time);
    },
  };
}

/** Whether publish held back the result, because a credential is in it. */
const isBlocked = () => existsSync(runFiles().blocked);

/** Publishes the run, or the reasons why it was refused. */
async function publish(
  { kind }: Run,
  secrets: Partial<AssetSecrets> = {},
): Promise<void> {
  announce("Stage", "Publish");
  const isPublished = await runStage("publish.ts", {
    variables: {
      // Only to keep them out of everything that is published.
      ...secrets,
      GITHUB_TOKEN: await createAppToken(
        kind === "scan"
          ? { issues: "write" }
          : { contents: "write", issues: "write", pull_requests: "write" },
      ),
    },
  });
  if (isBlocked()) runLog?.end("blocked");
  if (isPublished) return;
  runLog?.end("not published");
  throw new Stop("Publishing failed. The reason is above.");
}

async function work(
  run: Run,
  folder: string,
  onStart: () => void,
): Promise<void> {
  const secrets = run.assets.length > 0 ? readAssetSecrets() : {};
  keepAwake();
  // The stages get the signal, too, because they belong to the same terminal.
  process.on("SIGINT", () => {
    isCancelled = true;
  });
  try {
    await letAgentWork(folder, secrets, () => {
      hasStarted = true;
      onStart();
    });
  } finally {
    removeContainers();
  }
  if (isCancelled) {
    runLog?.end("cancelled");
    throw new Stop("Cancelled. Nothing was published.");
  }
  try {
    await publish(run, secrets);
    runLog?.end("published");
  } finally {
    if (existsSync(runFiles().agentRun))
      runLog?.say(
        `Ticket #${run.ticket}: ${isBlocked() ? "blocked" : readAgentRun().outcome}.`,
      );
    if (existsSync(runFiles().attachments))
      runLog?.say(`The transcript is in ${runFiles().attachments}`);
  }
}

async function buildByLabel(ticket: number): Promise<void> {
  const github = await connectForReading();
  const start = await findMacStart(github, ticket);
  const time = start && labelTime(await github.events(ticket), start.label);
  if (!time)
    throw new Stop(
      `Ticket #${ticket} has none of the labels ${[...MAC_LABELS.keys()].join(" and ")}.`,
    );
  const { wasStarted, onStart } = rememberStart(ticket, time);
  if (wasStarted) {
    const writing = await connectAsApp({ issues: "write" });
    await writing.comment(ticket, describeBrokenRun(runSource(), start.kind));
    for (const label of start.labels) await writing.removeLabel(ticket, label);
    console.log(`The last run of ticket #${ticket} broke off. Said so there.`);
    return;
  }
  const folder = createFolder(ticket, start.kind);
  const run = await prepareByLabel(github, ticket, start);
  if (run.refusals.length > 0) {
    await publish(run);
    runLog?.end("refused");
  } else await work(run, folder, onStart);
}

async function build({ ticket, byLabel }: Start): Promise<void> {
  takeLock();
  if (existsSync(LEAK_MARKER))
    throw new Stop(
      "An earlier run found the Google login in its results. End the login with google-login.ts revoke, and sign in again.",
    );
  // Those of a run that was killed: its agent may still be at work, with the same login.
  removeContainers();
  if (byLabel) return buildByLabel(ticket);
  const folder = createFolder(ticket, "implement");
  const run = await prepareByConfirmation(ticket);
  return work(run, folder, () => {});
}

try {
  setVariables();
  process.env["FACTORY_SANDBOX"] ??= fileURLToPath(
    new URL("container.ts", import.meta.url),
  );
  await build(readStart());
} catch (error) {
  runLog?.add(error instanceof Error ? error.message : String(error));
  // Unless it is already known better.
  runLog?.end(hasStarted ? "broke off" : "not started");
  if (!(error instanceof Stop)) throw error;
  console.error(`\n${error.message}`);
  process.exitCode = 1;
}
