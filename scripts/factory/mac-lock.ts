// Makes sure that only one run at a time takes place on this Mac.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Creates the lock file, or throws if another run has it. It is removed when this program ends. */
export function takeLock(file: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const take = () => writeFileSync(file, String(process.pid), { flag: "wx" });
  try {
    take();
  } catch {
    const pid = Number(readFileSync(file, "utf8"));
    if (pid > 0 && isRunning(pid))
      throw new Error(
        `Another run is still going on (process ${pid}). Only one at a time is possible.`,
      );
    // It was left behind, for example when the Mac was switched off.
    rmSync(file);
    take();
  }
  process.on("exit", () => rmSync(file, { force: true }));
}
