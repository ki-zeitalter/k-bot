import { spawn } from "node:child_process";
import { requireEnv } from "./actions.ts";
import { NPM_REGISTRY } from "./image.ts";
import { copyToLog } from "./log.ts";

/** How long to wait for the rest of the output once the container has stopped. */
const OUTPUT_LIMIT_MS = 5000;

/** How long the container may take to stop after its time limit. */
const STOP_LIMIT_MS = 30_000;

export type SandboxResult =
  | { ended: "by itself"; exitCode: number }
  | { ended: "at time limit" }
  /** `stop` was called. The command may have ended by itself just before; `exitCode` tells. */
  | { ended: "when stopped"; exitCode: number };

/** Exit code of a container whose command was still running when it was stopped. */
export const KILLED = 137;

type SandboxOptions = {
  mount: string;
  cwd: string;
  env?: string[];
  /** All hosts it may reach, if not only the npm registry. */
  hosts?: string[];
  /** `<IPv4 address>:<port>`, like `assetRelay`. */
  relay?: string;
  assetRelay?: string;
  inboundPort?: number;
  /** Folders inside `mount` that nobody in the container can change. */
  readOnly?: string[];
  /** For the container in which `agy` works with a Google login. */
  login?: { hosts: string[]; volume?: string };
  command: string[];
  timeLimitMs?: number;
};

const repeated = (name: string, values: string[] = []) =>
  values.flatMap((value) => [name, value]);
const optional = (name: string, value?: string | number) =>
  value ? [name, String(value)] : [];

/** The arguments of the program that starts the container, as described at `startInSandbox`. */
export function sandboxArguments(options: SandboxOptions): string[] {
  const { mount, cwd, command } = options;
  return [
    "--mount",
    mount,
    "--cwd",
    cwd,
    ...repeated("--env", options.env),
    ...repeated("--host", options.hosts ?? [NPM_REGISTRY]),
    ...optional("--relay", options.relay),
    ...optional("--asset-relay", options.assetRelay),
    ...optional("--inbound-port", options.inboundPort),
    ...repeated("--read-only", options.readOnly),
    ...repeated("--login-host", options.login?.hosts),
    ...optional("--login-volume", options.login?.volume),
    "--",
    ...command,
  ];
}

/**
 * Starts a command in the factory container. The result is there once the container has stopped. Its
 * output goes to the log, made safe by `log.ts`.
 *
 * FACTORY_SANDBOX is the program that starts the container:
 *
 *     <program> --mount <dir> --cwd <dir> [--env <NAME>]... --host <host>...
 *         [--relay <address>:<port>] [--asset-relay <address>:<port>] [--inbound-port <port>]
 *         [--read-only <dir>]... [--login-host <host>... [--login-volume <name>]] -- <command> <args>...
 *
 * - `--mount` is writable inside, under the same path as outside. So is the folder
 *   `scripts/` that this file is in, but read-only. Nothing else from outside is visible.
 * - `--env` passes on one variable by name. The command sees no others from outside.
 * - `--host` names a host the command may reach on TCP 443; it reaches no others, apart from
 *   `--relay`, the relay's IPv4 address and port in another container, and `--asset-relay`, the same of
 *   the asset relay (ADR 0008), whose URL the command finds in the variable ASSET_RELAY_URL.
 * - `--inbound-port` is the TCP port at which other containers may connect. Without it, none can.
 * - `--read-only` names a folder inside `--mount` that nobody in the container can change, nor replace
 *   by moving away a folder around it.
 * - `--login-host` is for the container in which `agy` works with a Google login (ADR 0007). The
 *   command then runs as the user `agy`, and it alone reaches these hosts. The shells, `git` and all
 *   other programs that it looks up by their names run as `dev` and reach only the hosts of `--host`.
 *   `--login-volume` is the volume with the login, which only `agy` can read. With a login,
 *   only the programs that run as `dev` reach the asset relay and get its variable, but not `agy`.
 *   `--relay` has no effect then.
 * - Every call is a new container; only files in `--mount` last from one to the next, and the login
 *   in its volume.
 * - It ends with the command's exit code, and not with 0 if the container did not start.
 * - On SIGTERM, which it gets at the time limit or from `stop`, it stops the container with
 *   everything in it, and ends once the container has stopped: with 137 if the command was still
 *   running, otherwise with the command's exit code.
 */
export function startInSandbox(options: SandboxOptions): {
  result: Promise<SandboxResult>;
  /** Does nothing if it has already ended. */
  stop: () => void;
} {
  const program = requireEnv("FACTORY_SANDBOX");
  const { command, timeLimitMs } = options;
  const child = spawn(program, sandboxArguments(options), {
    stdio: ["ignore", "pipe", "pipe"],
  });
  copyToLog(child.stdout, process.stdout);
  copyToLog(child.stderr, process.stderr);

  const { promise, resolve, reject } = Promise.withResolvers<SandboxResult>();
  let stopped: "at time limit" | "when stopped" | undefined;
  let stopTimer: NodeJS.Timeout | undefined;
  function stop(reason: "at time limit" | "when stopped"): void {
    if (stopped || child.exitCode !== null || child.signalCode !== null) return;
    stopped = reason;
    child.kill("SIGTERM");
    stopTimer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("The container did not stop."));
    }, STOP_LIMIT_MS);
  }

  let outputTimer: NodeJS.Timeout | undefined;
  const limitTimer =
    timeLimitMs === undefined
      ? undefined
      : setTimeout(() => stop("at time limit"), timeLimitMs);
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
    const exitCode = status ?? 1;
    if (stopped === "at time limit") {
      console.log(`${command[0]} was stopped at its time limit.`);
      resolve({ ended: stopped });
      return;
    }
    if (stopped) {
      resolve({ ended: stopped, exitCode });
      return;
    }
    if (exitCode !== 0)
      console.log(`${command[0]} ended with exit code ${exitCode}.`);
    resolve({ ended: "by itself", exitCode });
  });

  return { result: promise, stop: () => stop("when stopped") };
}

/** Runs a command in the factory container and returns once the container has stopped. */
export function runInSandbox(
  options: SandboxOptions & { timeLimitMs: number },
): Promise<SandboxResult> {
  return startInSandbox(options).result;
}
