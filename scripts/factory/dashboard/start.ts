// Keeps the dashboard running beside the service, as a program of its own: neither an error in it nor
// the times in which the service waits for git or the container program affect the other.
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

/** After so many failed starts in a row, somebody has to know. The first ones may be a restart. */
const REPORT_AFTER = 3;

/** If it ran for so long, it had started. */
const WORKED_MS = 60_000;

/** Starts it again whenever it ends, until `stop` is called. */
export function startDashboard(options: {
  retryMs: number;
  /** Called once if it does not get going. */
  onFailure: () => void;
}): { stop: () => void } {
  let child: ChildProcess | undefined;
  let timer: NodeJS.Timeout | undefined;
  let failures = 0;
  let isStopped = false;

  function start(): void {
    const startedAt = Date.now();
    child = spawn(
      process.execPath,
      [fileURLToPath(new URL("server.ts", import.meta.url))],
      // It ends with its input, which nobody writes to.
      { stdio: ["pipe", "inherit", "inherit"] },
    );
    child.on("error", (error) => console.error(error.message));
    child.on("close", () => {
      if (isStopped) return;
      failures = Date.now() - startedAt > WORKED_MS ? 1 : failures + 1;
      if (failures === REPORT_AFTER) options.onFailure();
      timer = setTimeout(start, options.retryMs);
    });
  }

  start();
  return {
    stop: () => {
      isStopped = true;
      clearTimeout(timer);
      child?.kill();
    },
  };
}
