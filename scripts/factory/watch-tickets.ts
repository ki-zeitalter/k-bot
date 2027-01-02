// Builds tickets and runs Architecture Scans on the code owner's Mac as soon as a ticket has one of the
// MAC_LABELS (ADR 0007):
//
//   node scripts/factory/watch-tickets.ts install     starts it now and at each login on this Mac
//   node scripts/factory/watch-tickets.ts uninstall   ends it, with a run that is going on
//
// macOS runs it with `run`, from a clone of `main` of its own, so that it does not depend on what the
// code owner has checked out. It follows `main` by itself. The work is done by build-ticket.ts, and
// dashboard/ shows it.
import { spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DASHBOARD_URL } from "./dashboard/address.ts";
import { listRuns } from "./dashboard/runs.ts";
import { startDashboard } from "./dashboard/start.ts";
import { messageOf } from "./error-message.ts";
import { createGit } from "./git.ts";
import type { GitHub } from "./github.ts";
import { ENGINE } from "./image.ts";
import { MAC_HOME } from "./mac-lock.ts";
import {
  connectAsApp,
  LOCAL_REPO,
  MAC_LABELS,
  REMOTE,
  setVariables,
  usesImage,
} from "./mac.ts";
import type { RunKind } from "./run-files.ts";
import { LOGS, writeStatus, type ServiceStatus } from "./service-status.ts";

const LABELS = [...MAC_LABELS.keys()].join(" or ");

const SERVICE = "k-bot-factory";
const CLONE = join(MAC_HOME, "main");
const PLIST = join(homedir(), "Library", "LaunchAgents", `${SERVICE}.plist`);

const POLL_MS = Number(process.env["FACTORY_TEST_POLL_MS"] ?? 60_000);
/** After a run that could not start, for example because the quota is used up. */
const RETRY_MS = 30 * POLL_MS;
/** How often it looks for a new `main` while no ticket waits. */
const UPDATE_MS = 10 * POLL_MS;
/** A token of the App lasts an hour. */
const TOKEN_MS = 50 * 60_000;

function log(text: string): void {
  console.log(`${new Date().toISOString()} ${text}`);
}

let serviceStatus: ServiceStatus = { waiting: [] };

function setStatus(more: Partial<ServiceStatus>): void {
  serviceStatus = { ...serviceStatus, ...more };
  writeStatus(serviceStatus);
}

/** Shows a message on the Mac, because nobody reads the log. */
function notify(text: string): void {
  log(text);
  const script = [
    "on run argv",
    'display notification (item 1 of argv) with title "k-bot factory"',
    "end run",
  ];
  spawnSync("osascript", [...script.flatMap((line) => ["-e", line]), text], {
    stdio: "ignore",
  });
}

/** Brings the clone to the newest `main`. Returns whether that changed anything. */
function updateClone(): boolean {
  const git = createGit(CLONE);
  const before = git("rev-parse", "HEAD");
  git("fetch", "--quiet", "origin", "main");
  git("reset", "--quiet", "--hard", "FETCH_HEAD");
  return git("rev-parse", "HEAD") !== before;
}

const engineAnswers = () =>
  spawnSync(ENGINE, ["info"], { stdio: "ignore" }).status === 0;

/** Podman's virtual machine does not start with the Mac. */
function startEngine(): void {
  if (!usesImage || engineAnswers()) return;
  if (ENGINE === "podman")
    spawnSync(ENGINE, ["machine", "start"], { stdio: "ignore" });
  if (!engineAnswers()) throw new Error(`${ENGINE} is not running.`);
}

/** A ticket that waits, and for what. */
type Waiting = { ticket: number; kind: RunKind };

type RunResult = {
  /** Whether the run ended as it should. */
  isDone: boolean;
  /** File in `LOGS`. */
  log: string;
};

/** Builds one ticket or scans for it, with a log of its own. */
async function startRun({ ticket, kind }: Waiting): Promise<RunResult> {
  mkdirSync(LOGS, { recursive: true, mode: 0o700 });
  const time = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const name = `${ticket}-${time}.log`;
  const file = join(LOGS, name);
  log(
    `${kind === "scan" ? "Scanning for" : "Building"} ticket #${ticket}. Log: ${file}`,
  );
  const output = openSync(file, "w", 0o600);
  try {
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL("build-ticket.ts", import.meta.url)),
        String(ticket),
        "--by-label",
      ],
      { stdio: ["ignore", output, output] },
    );
    const exitCode = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", resolve);
    });
    return { isDone: exitCode === 0, log: name };
  } finally {
    closeSync(output);
  }
}

/**
 * The first of the listed tickets that has one of the labels now. GitHub's list can lag behind, so a ticket
 * that was just built may still be in it.
 */
async function findLabelled(
  github: GitHub,
  listed: { number: number }[],
): Promise<Waiting | undefined> {
  for (const { number } of listed) {
    const labels = await github.labels(number);
    for (const [label, kind] of MAC_LABELS)
      if (labels.includes(label)) return { ticket: number, kind };
  }
  return undefined;
}

/**
 * Whether a ticket whose run failed waits for another try. After the agent has started, publish removes
 * the label, also if it fails.
 */
async function isStillLabelled(
  connect: () => Promise<GitHub>,
  ticket: number,
): Promise<boolean> {
  try {
    return (
      (await findLabelled(await connect(), [{ number: ticket }])) !== undefined
    );
  } catch {
    // Better no promise than a wrong one.
    return false;
  }
}

/** Says how the run of a ticket ended, so that the code owner knows when there is a PR to review. */
function reportEnd(ticket: number): void {
  const run = listRuns().runs.find((other) => other.ticket === ticket);
  const result = run
    ? `${run.title}: ${run.status}.${run.pullRequest || run.kind === "scan" ? "" : " There is no PR."}`
    : "The ticket says how it ended.";
  notify(`Ticket #${ticket} is done. ${result}`);
}

function createConnection(): () => Promise<GitHub> {
  let connection: { github: GitHub; until: number } | undefined;
  return async () => {
    if (!connection || Date.now() > connection.until)
      connection = {
        github: await connectAsApp({ issues: "read" }),
        until: Date.now() + TOKEN_MS,
      };
    return connection.github;
  };
}

/** Works until the scripts on `main` have changed. Then macOS starts the new version. */
async function watch(): Promise<void> {
  // It resets this folder, so it must never be one in which somebody works.
  if (LOCAL_REPO !== CLONE)
    throw new Error("Start it with `watch-tickets.ts install`.");
  // Not what it was doing before a restart.
  setStatus({});
  const dashboard = startDashboard({
    retryMs: POLL_MS / 6,
    onFailure: () =>
      notify(
        `The dashboard does not start. The factory works without it. The reason is in ${join(MAC_HOME, "watch.log")}.`,
      ),
  });
  try {
    await work();
  } finally {
    dashboard.stop();
  }
}

/** The tickets that have one of the labels, oldest first, for the dashboard, too. */
async function askForTickets(github: GitHub, building?: number) {
  const tickets = new Map<number, { number: number; title: string }>();
  for (const label of MAC_LABELS.keys())
    for (const ticket of await github.ticketsWith(label))
      tickets.set(ticket.number, ticket);
  const listed = [...tickets.values()].toSorted((a, b) => a.number - b.number);
  setStatus({
    checkedAt: new Date().toISOString(),
    waiting: listed.filter(({ number }) => number !== building),
  });
  return listed;
}

/** Lets a run work on a ticket and keeps the dashboard up to date meanwhile. */
async function runAndWatch(
  waiting: Waiting,
  connect: () => Promise<GitHub>,
): Promise<RunResult> {
  const { ticket } = waiting;
  setStatus({
    building: ticket,
    problem: undefined,
    waiting: serviceStatus.waiting.filter(({ number }) => number !== ticket),
  });
  const timer = setInterval(() => {
    connect()
      .then((github) => askForTickets(github, ticket))
      // The dashboard shows how old the last answer is.
      .catch(() => {});
  }, POLL_MS);
  try {
    return await startRun(waiting);
  } finally {
    clearInterval(timer);
    setStatus({ building: undefined });
  }
}

/** Looks for tickets and builds them, until there is a new version. */
async function work(): Promise<void> {
  const connect = createConnection();
  let updatedAt = Date.now();
  let problem = "";
  /** Tells the code owner once, not again and again while it lasts. */
  const report = (text: string) => {
    if (text !== problem) notify(text);
    problem = text;
  };
  log(`Waiting for tickets with the label ${LABELS}.`);
  for (;;) {
    let waitMs = POLL_MS;
    try {
      const github = await connect();
      const listed = await askForTickets(github);
      if (listed.length > 0 || Date.now() - updatedAt > UPDATE_MS) {
        if (updateClone()) return log("There is a new version of main.");
        updatedAt = Date.now();
      }
      if (listed.length > 0) startEngine();
      setStatus({ problem: undefined });
      // Only now, because the label may have been removed in the meantime.
      const waiting = await findLabelled(github, listed);
      if (waiting) {
        const { ticket, kind } = waiting;
        const { isDone, log: name } = await runAndWatch(waiting, connect);
        if (isDone) {
          reportEnd(ticket);
          problem = "";
          waitMs = 0;
        } else {
          const failure =
            kind === "scan"
              ? `The Architecture Scan for ticket #${ticket} failed.`
              : `Ticket #${ticket} could not be built.`;
          waitMs = RETRY_MS;
          const triesAgain = await isStillLabelled(connect, ticket);
          setStatus({
            problem: {
              text: failure,
              log: name,
              ...(triesAgain && {
                retryAt: new Date(Date.now() + waitMs).toISOString(),
              }),
            },
          });
          report(
            `${failure} The reason is at ${DASHBOARD_URL}.${triesAgain ? " The factory tries again every half hour." : ""}`,
          );
        }
      }
    } catch (error) {
      // For example, there is no network. The next round may work.
      const text = messageOf(error);
      report(text);
      setStatus({
        problem: {
          text,
          retryAt: new Date(Date.now() + waitMs).toISOString(),
        },
      });
    }
    await sleep(waitMs);
  }
}

const escapeXml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** The description of the service for macOS. */
function describeService(): string {
  const program = join(CLONE, "scripts", "factory", "watch-tickets.ts");
  const args = [process.execPath, program, "run"];
  const output = escapeXml(join(MAC_HOME, "watch.log"));
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${SERVICE}</string>
  <key>ProgramArguments</key>
  <array>${args.map((arg) => `<string>${escapeXml(arg)}</string>`).join("")}</array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${escapeXml(process.env["PATH"] ?? "")}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${output}</string>
  <key>StandardErrorPath</key><string>${output}</string>
</dict>
</plist>
`;
}

const domain = () => `gui/${process.getuid?.()}`;

/** Ends the service, if it is there. */
function stopService(): void {
  spawnSync("launchctl", ["bootout", `${domain()}/${SERVICE}`], {
    stdio: "ignore",
  });
}

async function install(): Promise<void> {
  // It must not work in the clone while that changes.
  stopService();
  if (existsSync(CLONE)) updateClone();
  else {
    mkdirSync(MAC_HOME, { recursive: true });
    createGit(MAC_HOME)(
      "clone",
      "--quiet",
      "--branch",
      "main",
      "--template=",
      REMOTE,
      CLONE,
    );
  }
  if (!existsSync(join(CLONE, "scripts", "factory", "watch-tickets.ts")))
    throw new Error("main on GitHub does not have this program yet.");
  mkdirSync(dirname(PLIST), { recursive: true });
  writeFileSync(PLIST, describeService());
  // macOS may need a moment until the old service has ended.
  for (let attempt = 1; attempt <= 10; attempt++) {
    const { status, error } = spawnSync(
      "launchctl",
      ["bootstrap", domain(), PLIST],
      { stdio: "ignore" },
    );
    if (error) throw new Error("This works only on a Mac.");
    if (status === 0) {
      console.log(
        `The factory now works on tickets with the label ${LABELS}, also after a restart.\nThe dashboard is at ${DASHBOARD_URL}`,
      );
      return;
    }
    await sleep(1000);
  }
  throw new Error("macOS did not start the service.");
}

function uninstall(): void {
  stopService();
  rmSync(PLIST, { force: true });
  console.log(
    "The factory no longer looks for labels. If a run was going on, it was ended.",
  );
}

const ACTIONS: Record<string, () => Promise<void> | void> = {
  install,
  uninstall,
  run: watch,
};
const action = ACTIONS[process.argv[2] ?? ""];
if (!action || process.argv.length !== 3)
  throw new Error("Usage: watch-tickets.ts install|uninstall");
setVariables();
await action();
