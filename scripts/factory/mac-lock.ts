// Makes sure that on this Mac only one program at a time works with the Google login or starts and
// removes containers for it.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Everything of the factory on this Mac: the lock, and a folder for each run. */
export const MAC_HOME = join(homedir(), ".k-bot-factory");

/** Is there from the time a run finds the login in its results until the login is revoked. */
export const LEAK_MARKER = join(MAC_HOME, "login-may-have-leaked");

/** Has the time of the label for which the agent last started on a ticket. */
export const startedFile = (ticket: number) =>
  join(MAC_HOME, "started", String(ticket));

const LOCK = join(MAC_HOME, "lock");

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Creates a file with this program's process ID, or returns false if the file exists. */
function create(file: string): boolean {
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" });
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST")
      return false;
    throw error;
  }
}

/** The program that has the lock, if it is still running. */
export function runningPid(): number | undefined {
  try {
    const pid = Number(readFileSync(LOCK, "utf8"));
    return pid > 0 && isRunning(pid) ? pid : undefined;
  } catch {
    // There is no lock.
    return undefined;
  }
}

/** Fails if the lock belongs to a program that is still running. */
function requireLeftBehind(): void {
  const pid = Number(readFileSync(LOCK, "utf8"));
  if (pid > 0 && isRunning(pid))
    throw new Error(
      `Another run is still going on (process ${pid}). Only one at a time is possible.`,
    );
}

/** Creates the lock file, or throws if another program has it. It is removed when this one ends. */
export function takeLock(): void {
  mkdirSync(MAC_HOME, { recursive: true });
  if (!create(LOCK)) {
    requireLeftBehind();
    // It was left behind, for example when the Mac was switched off. Only one program at a time may
    // replace it, or else a second one could remove the new lock of the first.
    const replacing = `${LOCK}-replacing`;
    if (!create(replacing))
      throw new Error(
        `Another run is just starting. If there is none, delete ${replacing}.`,
      );
    try {
      requireLeftBehind();
      rmSync(LOCK);
      if (!create(LOCK)) throw new Error("Another run has just started.");
    } finally {
      rmSync(replacing);
    }
  }
  process.on("exit", () => rmSync(LOCK, { force: true }));
}
