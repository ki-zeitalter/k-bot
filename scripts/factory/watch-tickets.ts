// Builds tickets on the code owner's Mac as soon as they have the label MAC_LABEL (ADR 0007):
//
//   node scripts/factory/watch-tickets.ts install     starts it now and at each login on this Mac
//   node scripts/factory/watch-tickets.ts uninstall   ends it, with a run that is going on
//
// macOS runs it with `run`, from a clone of `main` of its own, so that it does not depend on what the
// code owner has checked out. It follows `main` by itself. The work is done by build-ticket.ts.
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
import { MAC_LABEL } from "./actions.ts";
import { createGit } from "./git.ts";
import type { GitHub } from "./github.ts";
import { ENGINE } from "./image.ts";
import { MAC_HOME } from "./mac-lock.ts";
import {
  connectAsApp,
  LOCAL_REPO,
  REMOTE,
  setVariables,
  usesImage,
} from "./mac.ts";

const SERVICE = "k-bot-factory";
const CLONE = join(MAC_HOME, "main");
const LOGS = join(MAC_HOME, "logs");
const PLIST = join(homedir(), "Library", "LaunchAgents", `${SERVICE}.plist`);

const POLL_MS = Number(process.env["FACTORY_TEST_POLL_MS"] ?? 60_000);
/** After a run that could not start, for example because the quota is used up. */
const RETRY_MS = 30 * POLL_MS;
/** A token of the App lasts an hour. */
const TOKEN_MS = 50 * 60_000;

function log(text: string): void {
  console.log(`${new Date().toISOString()} ${text}`);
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

/** Builds one ticket, with a log of its own. Returns whether the run ended as it should. */
async function build(ticket: number): Promise<boolean> {
  mkdirSync(LOGS, { recursive: true, mode: 0o700 });
  const time = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const file = join(LOGS, `${ticket}-${time}.log`);
  log(`Building ticket #${ticket}. Log: ${file}`);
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
    const status = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", resolve);
    });
    return status === 0;
  } finally {
    closeSync(output);
  }
}

/**
 * The first of the listed tickets that has the label now. GitHub's list can lag behind, so a ticket
 * that was just built may still be in it.
 */
async function findLabelled(
  github: GitHub,
  listed: number[],
): Promise<number | undefined> {
  for (const ticket of listed)
    if ((await github.labels(ticket)).includes(MAC_LABEL)) return ticket;
  return undefined;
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
  const connect = createConnection();
  let problem = "";
  /** Tells the code owner once, not again and again while it lasts. */
  const report = (text: string) => {
    if (text !== problem) notify(text);
    problem = text;
  };
  log(`Waiting for tickets with the label ${MAC_LABEL}.`);
  for (;;) {
    let waitMs = POLL_MS;
    try {
      const github = await connect();
      const listed = await github.ticketsWith(MAC_LABEL);
      if (listed.length > 0) {
        if (updateClone()) return log("There is a new version of main.");
        startEngine();
      }
      // Only now, because the label may have been removed in the meantime.
      const ticket = await findLabelled(github, listed);
      if (ticket !== undefined) {
        if (await build(ticket)) {
          log(`Ticket #${ticket} is done.`);
          problem = "";
          waitMs = 0;
        } else {
          report(
            `Ticket #${ticket} could not be built. The reason is in ${LOGS}. The factory tries again every half hour.`,
          );
          waitMs = RETRY_MS;
        }
      }
    } catch (error) {
      // For example, there is no network. The next round may work.
      report(error instanceof Error ? error.message : String(error));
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
        `The factory now builds tickets with the label ${MAC_LABEL}, also after a restart.`,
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
