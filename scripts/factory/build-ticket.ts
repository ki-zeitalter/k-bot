// Builds a ticket on the code owner's Mac with their Google subscription (ADR 0007):
//
//   node scripts/factory/build-ticket.ts <ticket number>
//
// Does what the workflow does for the label, in the same three stages. The code owner's confirmation
// takes the place of the label: it approves exactly the text shown.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { TRIGGER_LABEL } from "./actions.ts";
import { createGit } from "./git.ts";
import { createAppToken } from "./github-app.ts";
import { connectToGitHub, type GitHub } from "./github.ts";
import { CONTAINER_LABEL, ENGINE } from "./image.ts";
import { MAC_HOME, takeLock } from "./mac-lock.ts";
import { branchOf, writeRun } from "./prepared-run.ts";
import { readAgentRun, runFiles } from "./run-files.ts";
import { findStateRefusals } from "./ticket-state.ts";
import { AGENT_LIMIT_MINUTES, STAGE_LIMIT_MS } from "./time-limits.ts";
import { readTrustedAuthors } from "./trusted-authors.ts";
import { readTrustedText, type TrustedText } from "./trusted-text.ts";

/** Something the code owner has to know or solve; there is no point in a stack trace. */
class Stop extends Error {}

const REMOTE =
  process.env["FACTORY_TEST_REMOTE"] ??
  "https://github.com/ki-zeitalter/k-bot.git";
const LOCAL_REPO =
  process.env["FACTORY_TEST_REPO"] ??
  fileURLToPath(new URL("../..", import.meta.url));
/** Tests replace the container, and then there is no image. */
const usesImage = process.env["FACTORY_SANDBOX"] === undefined;

/** Sets what the scripts of the stages get from GitHub Actions and the workflow otherwise. */
function setVariables(): void {
  const api = process.env["FACTORY_TEST_API"] ?? "https://api.github.com";
  Object.assign(process.env, {
    GITHUB_REPOSITORY: "ki-zeitalter/k-bot",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_API_URL: api,
    GITHUB_GRAPHQL_URL: `${api}/graphql`,
    FACTORY_ON_MAC: "true",
    FACTORY_AGENT: "gemini-login",
    FACTORY_AGENT_TIME_LIMIT_MINUTES: String(AGENT_LIMIT_MINUTES),
    FACTORY_ENGINE: ENGINE,
  });
  process.env["FACTORY_SANDBOX"] ??= fileURLToPath(
    new URL("container.ts", import.meta.url),
  );
  // A token of the code owner must not be used by accident.
  delete process.env["GITHUB_TOKEN"];
}

function readTicketNumber(): number {
  const [number, ...others] = process.argv.slice(2);
  if (!/^[1-9]\d*$/.test(number ?? "") || others.length > 0)
    throw new Stop("Usage: build-ticket.ts <ticket number>");
  return Number(number);
}

/** Connects with a token of the App that can only read. */
async function connectForReading(): Promise<GitHub> {
  process.env["GITHUB_TOKEN"] = await createAppToken({
    issues: "read",
    pull_requests: "read",
  });
  const github = connectToGitHub();
  delete process.env["GITHUB_TOKEN"];
  return github;
}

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

/** Reasons not to build the ticket now, whatever its text says. */
async function findObstacles(
  github: GitHub,
  number: number,
): Promise<string[]> {
  const refusals = await findStateRefusals(github, number, branchOf(number));
  if ((await github.labels(number)).includes(TRIGGER_LABEL))
    refusals.push(
      `The ticket has the label \`${TRIGGER_LABEL}\`, so a run on GitHub may be building it.`,
    );
  return refusals;
}

function stopIfRefused(refusals: string[]): void {
  if (refusals.length > 0)
    throw new Stop(
      `The factory refuses this ticket:\n\n${refusals.map((reason) => `- ${reason}`).join("\n")}`,
    );
}

async function readTicket(
  github: GitHub,
  number: number,
): Promise<ShownTicket> {
  // First, so that everything that changes from now on counts as changed later.
  const now = await github.now();
  const { title, body, createdAt, lastEditedAt } = await github.ticket(number);
  const text = await readTrustedText(github, readTrustedAuthors(), {
    issue: { number, title, body },
    findTime: () => Promise.resolve(now),
    name: "this run started",
  });
  const refusals = [...text.refusals, ...(await findObstacles(github, number))];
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
      stdio: ["ignore", "inherit", "inherit"],
      ...(options.timeLimitMs && {
        timeout: options.timeLimitMs,
        killSignal: "SIGKILL",
      }),
    },
  );
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (status) => resolve(status === 0));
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
async function letAgentWork(folder: string): Promise<void> {
  if (usesImage) {
    const isReady =
      (await runStage("build-image.ts")) &&
      (await runStage("check-image.ts", {
        variables: { RUNNER_TEMP: folder },
      })) &&
      (await runStage("google-login.ts", { args: ["check"] }));
    if (!isReady)
      throw new Stop("The agent did not start. The reason is above.");
  }
  await runStage("agent-run.ts", {
    variables: {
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

async function buildTicket(ticket: number): Promise<void> {
  takeLock();
  // Those of a run that was killed: its agent may still be at work, with the same login.
  removeContainers();
  const time = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const folder = join(MAC_HOME, "runs", `${ticket}-${time}`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  process.env["FACTORY_RUN_DIR"] = join(folder, "run");
  cloneMain(folder);

  const shown = await readTicket(await connectForReading(), ticket);
  stopIfRefused(shown.refusals);
  if (!(await isConfirmed(shown))) throw new Stop("Nothing was started.");
  // Again and with a new token, because the question may have waited for hours.
  stopIfRefused(await findObstacles(await connectForReading(), ticket));
  const run = writeRun(ticket, shown.text, []);

  keepAwake();
  // The stages get the signal, too, because they belong to the same terminal.
  process.on("SIGINT", () => {
    isCancelled = true;
  });
  try {
    await letAgentWork(folder);
  } finally {
    removeContainers();
  }
  if (isCancelled) throw new Stop("Cancelled. Nothing was published.");

  const isPublished = await runStage("publish.ts", {
    variables: {
      GITHUB_TOKEN: await createAppToken({
        contents: "write",
        issues: "write",
        pull_requests: "write",
      }),
    },
  });
  console.log(`Ticket #${run.ticket}: ${readAgentRun().outcome}.`);
  if (existsSync(runFiles().attachments))
    console.log(`The transcript is in ${runFiles().attachments}`);
  if (!isPublished) throw new Stop("Publishing failed. The reason is above.");
}

try {
  setVariables();
  await buildTicket(readTicketNumber());
} catch (error) {
  if (!(error instanceof Stop)) throw error;
  console.error(`\n${error.message}`);
  process.exitCode = 1;
}
