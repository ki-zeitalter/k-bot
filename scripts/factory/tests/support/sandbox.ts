#!/usr/bin/env node
// Stand-in for the factory container; the contract is in ../../sandbox.ts. It isolates nothing
// except the environment: like a container, the command sees only the variables passed on by name.
// It writes each call to the file FAKE_SANDBOX_LOG.
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  options: {
    mount: { type: "string" },
    cwd: { type: "string" },
    env: { type: "string", multiple: true, default: [] },
    host: { type: "string", multiple: true, default: [] },
  },
  allowPositionals: true,
});
const [command = "", ...args] = positionals;
const logFile = process.env["FAKE_SANDBOX_LOG"];
if (logFile)
  appendFileSync(
    logFile,
    `${JSON.stringify({ command: positionals, hosts: values.host })}\n`,
  );

const home = mkdtempSync(join(tmpdir(), "factory-sandbox-home-"));
const env: NodeJS.ProcessEnv = {
  // Tools that the image has and the machine that runs the tests may not have.
  PATH: `${fileURLToPath(new URL("bin", import.meta.url))}:${process.env["PATH"]}`,
  HOME: home,
  GIT_CONFIG_NOSYSTEM: "1",
};
for (const name of values.env) env[name] = process.env[name];

// In a process group of its own, so that everything in the "container" can be stopped at once.
const child = spawn(command, args, {
  cwd: values.cwd,
  env,
  stdio: "inherit",
  detached: true,
});
function stopAll(): void {
  try {
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  } catch {
    // Everything has already ended.
  }
}
process.on("SIGTERM", stopAll);
child.on("error", (error) => {
  console.error(error);
  rmSync(home, { recursive: true, force: true });
  process.exitCode = 1;
});
child.on("exit", (status) => {
  // Like in a container, nothing outlives the command.
  stopAll();
  rmSync(home, { recursive: true, force: true });
  process.exitCode = status ?? 1;
});
