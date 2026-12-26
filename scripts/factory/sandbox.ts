import { spawn } from "node:child_process";
import { requireEnv } from "./actions.ts";
import { NPM_REGISTRY } from "./image.ts";
import { copyToLog } from "./log.ts";

/** How long to wait for the rest of the output once the container has stopped. */
const OUTPUT_LIMIT_MS = 5000;

/** How long the container may take to stop after its time limit. */
const STOP_LIMIT_MS = 30_000;

export type SandboxResult =
  { ended: "by itself"; exitCode: number } | { ended: "at time limit" };

/**
 * Runs a command in the factory container and returns once the container has stopped. Its output
 * goes to the log, made safe by `log.ts`.
 *
 * FACTORY_SANDBOX is the program that starts the container:
 *
 *     <program> --mount <dir> --cwd <dir> [--env <NAME>]... --host <host>... -- <command> <args>...
 *
 * - `--mount` is writable inside, under the same path as outside. So is the folder
 *   `scripts/` that this file is in, but read-only. Nothing else from outside is visible.
 * - `--env` passes on one variable by name. The command sees no others from outside.
 * - `--host` names a host the command may reach on TCP 443; it reaches no others.
 * - Every call is a new container; only files in `--mount` last from one to the next.
 * - It ends with the command's exit code, and not with 0 if the container did not start.
 * - On SIGTERM, which it gets at the time limit, it stops the container with everything in it, and
 *   ends once the container has stopped.
 */
export function runInSandbox(options: {
  mount: string;
  cwd: string;
  env?: string[];
  /** Hosts it may reach in addition to the npm registry. */
  hosts?: string[];
  command: string[];
  timeLimitMs: number;
}): Promise<SandboxResult> {
  const program = requireEnv("FACTORY_SANDBOX");
  const { mount, cwd, command, timeLimitMs } = options;
  const env = (options.env ?? []).flatMap((name) => ["--env", name]);
  const hosts = [...(options.hosts ?? []), NPM_REGISTRY].flatMap((host) => [
    "--host",
    host,
  ]);

  return new Promise((resolve, reject) => {
    const child = spawn(
      program,
      ["--mount", mount, "--cwd", cwd, ...env, ...hosts, "--", ...command],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    copyToLog(child.stdout, process.stdout);
    copyToLog(child.stderr, process.stderr);
    let timedOut = false;
    let stopTimer: NodeJS.Timeout | undefined;
    let outputTimer: NodeJS.Timeout | undefined;
    const limitTimer = setTimeout(() => {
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
    child.on("exit", () => {
      clearTimers();
      // A process that outlived the container program could keep the output open.
      outputTimer = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, OUTPUT_LIMIT_MS);
    });
    child.on("close", (status) => {
      clearTimeout(outputTimer);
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
