#!/usr/bin/env node
// Stand-in for the factory container; the contract is in ../../sandbox.ts. It isolates nothing
// except the environment: like a container, the command sees only the variables passed on by name.
// It writes the start and end of each call to the file FAKE_SANDBOX_LOG. FAKE_RELAY_PROBLEM lets the
// relay fail: `does not start`, `ends by itself`, or `ends unnoticed`, where this program goes on.
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { commandForTests, isRelay } from "./relay-command.ts";

const { values, positionals } = parseArgs({
  options: {
    mount: { type: "string" },
    cwd: { type: "string" },
    env: { type: "string", multiple: true, default: [] },
    host: { type: "string", multiple: true, default: [] },
    relay: { type: "string" },
    "inbound-port": { type: "string" },
    "read-only": { type: "string", multiple: true, default: [] },
    "login-host": { type: "string", multiple: true, default: [] },
    "login-volume": { type: "string" },
  },
  allowPositionals: true,
});
const [command = "", ...args] = commandForTests(positionals);
function log(event: "started" | "ended"): void {
  const { mount, env: names, host: hosts, relay } = values;
  const access = {
    hosts,
    relay,
    inboundPort: values["inbound-port"],
    readOnly: values["read-only"],
    loginHosts: values["login-host"],
    loginVolume: values["login-volume"],
  };
  const entry = { event, command: positionals, mount, env: names, ...access };
  const file = process.env["FAKE_SANDBOX_LOG"];
  if (file) appendFileSync(file, `${JSON.stringify(entry)}\n`);
}
const problem = isRelay(positionals) && process.env["FAKE_RELAY_PROBLEM"];
if (problem === "does not start") process.exit(125);
log("started");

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
let isStopped = false;
process.on("SIGTERM", () => {
  isStopped = true;
  stopAll();
});
// By then, the agent is at work.
if (problem) setTimeout(stopAll, 1000);
child.on("error", (error) => {
  console.error(error);
  rmSync(home, { recursive: true, force: true });
  process.exitCode = 1;
});
child.on("exit", (status) => {
  // Like docker's for a killed container.
  const exitCode = status ?? (isStopped ? 137 : 1);
  if (problem === "ends unnoticed" && !isStopped) {
    const goOn = setInterval(() => {}, 1000);
    process.once("SIGTERM", () => clearInterval(goOn));
  }
  // Like in a container, nothing outlives the command.
  stopAll();
  log("ended");
  rmSync(home, { recursive: true, force: true });
  process.exitCode = exitCode;
});
