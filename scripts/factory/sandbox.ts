import { spawn } from "node:child_process";
import { requireEnv } from "./actions.ts";

/** How long the container may take to stop after its time limit. */
const STOP_LIMIT_MS = 30_000;

export type SandboxResult =
  { ended: "by itself"; exitCode: number } | { ended: "at time limit" };

/**
 * Runs a command in the factory container and returns once the container has stopped.
 *
 * FACTORY_SANDBOX is the program that starts the container:
 *
 *     <program> --mount <dir> --cwd <dir> [--env <NAME>]... -- <command> <args>...
 *
 * - `--mount` is writable inside, under the same path as outside. So is the folder
 *   `scripts/` that this file is in, but read-only. Nothing else from outside is visible.
 * - `--env` passes on one variable by name. The command sees no others from outside.
 * - Every call is a new container; only files in `--mount` last from one to the next.
 * - It ends with the command's exit code, and not with 0 if the container did not start.
 * - On SIGTERM, which it gets at the time limit, it stops the container with everything in it, and
 *   ends once the container has stopped.
 */
export function runInSandbox(options: {
  mount: string;
  cwd: string;
  env?: string[];
  command: string[];
  timeLimitMs?: number;
}): Promise<SandboxResult> {
  const program = requireEnv("FACTORY_SANDBOX");
  const { mount, cwd, command, timeLimitMs } = options;
  const env = (options.env ?? []).flatMap((name) => ["--env", name]);

  return new Promise((resolve, reject) => {
    const child = spawn(
      program,
      ["--mount", mount, "--cwd", cwd, ...env, "--", ...command],
      { stdio: ["ignore", "inherit", "inherit"] },
    );
    let timedOut = false;
    let stopTimer: NodeJS.Timeout | undefined;
    const limitTimer =
      timeLimitMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            child.kill("SIGTERM");
            stopTimer = setTimeout(() => {
              child.kill("SIGKILL");
              reject(new Error("The container did not stop."));
            }, STOP_LIMIT_MS);
          }, timeLimitMs);
    const clearTimers = () => {
      clearTimeout(limitTimer);
      clearTimeout(stopTimer);
    };

    child.on("error", (error) => {
      clearTimers();
      reject(error);
    });
    child.on("exit", (status) => {
      clearTimers();
      if (timedOut) {
        console.log(`${command[0]} was stopped at its time limit.`);
        resolve({ ended: "at time limit" });
        return;
      }
      const exitCode = status ?? 1;
      if (exitCode !== 0)
        console.log(`${command[0]} ended with exit code ${exitCode}.`);
      resolve({ ended: "by itself", exitCode });
    });
  });
}
