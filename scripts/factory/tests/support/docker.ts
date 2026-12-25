import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";

const DOCKER_BIN = fileURLToPath(new URL("docker-bin", import.meta.url));

export type Problem =
  | "does not build"
  | "does not start"
  | "starts slowly"
  | "loses its client"
  | "cannot be stopped"
  | "starts without the firewall";

/** A folder for one test and a fake docker, for running a script that starts containers. */
export function createDocker() {
  const dir = mkdtempSync(join(tmpdir(), "factory-docker-"));
  const daemon = join(dir, "daemon");
  mkdirSync(join(daemon, "containers"), { recursive: true });
  writeFileSync(join(daemon, "log"), "");
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

  return {
    dir,
    /** The arguments of all calls so far, without the `docker` itself. */
    calls: (): string[][] =>
      readFileSync(join(daemon, "log"), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line): string[] => JSON.parse(line)),
    running: () => readdirSync(join(daemon, "containers")),
    /** Starts a script that uses docker. */
    start(
      script: string,
      args: string[] = [],
      options: { env?: Record<string, string>; problem?: Problem } = {},
    ) {
      const child = spawn(script, args, {
        env: {
          PATH: `${DOCKER_BIN}:${process.env["PATH"]}`,
          FAKE_DOCKER_DIR: daemon,
          FAKE_DOCKER_PROBLEM: options.problem ?? "",
          ...options.env,
        },
      });
      let output = "";
      child.stdout.on("data", (chunk) => (output += String(chunk)));
      child.stderr.on("data", (chunk) => (output += String(chunk)));
      const ended = new Promise<{ status: number | null; output: string }>(
        (resolve, reject) => {
          child.on("error", reject);
          child.on("close", (status) => resolve({ status, output }));
        },
      );
      return { ended, kill: () => child.kill("SIGTERM") };
    },
  };
}
