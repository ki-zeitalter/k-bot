import { spawnSync } from "node:child_process";
import { requireEnv } from "./actions.ts";

/**
 * Runs a command in the factory container and returns once the container has stopped.
 *
 * FACTORY_SANDBOX is the program that starts the container:
 *
 *     <program> --mount <dir> --cwd <dir> [--env <NAME>]... -- <command> <args>...
 *
 * - `--mount` is writable inside, under the same path as outside. So is this folder with the
 *   factory's scripts, but read-only. Nothing else from outside is visible.
 * - `--env` passes on one variable by name. The command sees no others from outside.
 * - Every call is a new container; only files in `--mount` last from one to the next.
 */
export function runInSandbox(options: {
  mount: string;
  cwd: string;
  env?: string[];
  command: string[];
}): void {
  const program = requireEnv("FACTORY_SANDBOX");
  const env = (options.env ?? []).flatMap((name) => ["--env", name]);
  const { error, status } = spawnSync(
    program,
    [
      "--mount",
      options.mount,
      "--cwd",
      options.cwd,
      ...env,
      "--",
      ...options.command,
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  if (error) throw error;
  // Only a note: whoever runs inside can end with any code.
  if (status !== 0)
    console.log(`${options.command[0]} ended with exit code ${status}.`);
}
