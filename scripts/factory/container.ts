#!/usr/bin/env node
// Runs one command in a new factory container, as the program for FACTORY_SANDBOX; the contract is
// in sandbox.ts. The image's entrypoint sets up the firewall before it starts the command.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import {
  CONTAINER_LABEL,
  hostsVariable,
  IMAGE,
  NOT_STARTED,
  SCRIPTS_DIR,
} from "./image.ts";

const { values, positionals: command } = parseArgs({
  options: {
    mount: { type: "string" },
    cwd: { type: "string" },
    env: { type: "string", multiple: true, default: [] },
    host: { type: "string", multiple: true, default: [] },
    relay: { type: "string" },
    "inbound-port": { type: "string" },
  },
  allowPositionals: true,
});
const { mount, cwd } = values;
if (!mount || !cwd || command.length === 0)
  throw new Error(
    "Usage: container.ts --mount <dir> --cwd <dir> --host <host> -- <command>",
  );

const name = `k-bot-factory-${randomUUID()}`;

/** The arguments for a variable of the firewall, described in .devcontainer/firewall.sh. */
function firewallOption(variable: string, value: string | undefined) {
  return value === undefined ? [] : ["--env", `${variable}=${value}`];
}

/** Whether the container exists. If docker does not answer, it might. */
function mayExist(): boolean {
  const { status, stdout } = spawnSync(
    "docker",
    ["ps", "--all", "--quiet", "--filter", `name=${name}`],
    { encoding: "utf8", timeout: 5000 },
  );
  return status !== 0 || stdout.trim() !== "";
}

const client = spawn(
  "docker",
  [
    "run",
    "--rm",
    "--name",
    name,
    "--label",
    CONTAINER_LABEL,
    // Without this, a failed build would let docker look for the image on Docker Hub.
    "--pull",
    "never",
    "--init",
    // For the firewall. The entrypoint drops it before it starts the command.
    "--cap-add",
    "NET_ADMIN",
    "--security-opt",
    "no-new-privileges:true",
    // Chromium crashes with the default of 64 MB.
    "--shm-size",
    "1g",
    "--mount",
    `type=bind,source=${mount},target=${mount}`,
    "--mount",
    `type=bind,source=${SCRIPTS_DIR},target=${SCRIPTS_DIR},readonly`,
    "--workdir",
    cwd,
    "--env",
    hostsVariable(values.host),
    ...firewallOption("FIREWALL_RELAY", values.relay),
    ...firewallOption("FIREWALL_INBOUND_PORT", values["inbound-port"]),
    // Only the names: docker takes the values from its own environment.
    ...values.env.flatMap((variable) => ["--env", variable]),
    IMAGE,
    ...command,
  ],
  { stdio: ["ignore", "inherit", "inherit"] },
);

const exitCode = new Promise<number>((resolve) => {
  client.on("error", (error) => {
    console.error(error);
    resolve(NOT_STARTED);
  });
  client.on("exit", (status) => resolve(status ?? 1));
});

process.once("SIGTERM", () => {
  // Another signal must not end this program before the container.
  process.on("SIGTERM", () => {});
  void stop();
});

/** Kills the container; repeats it, because the container may not have been created yet. */
async function stop(): Promise<void> {
  while (client.pid && client.exitCode === null && client.signalCode === null) {
    spawnSync("docker", ["kill", name], { stdio: "ignore", timeout: 5000 });
    await sleep(250);
  }
}

process.exitCode = await exitCode;
if (process.exitCode === NOT_STARTED)
  console.error("The factory container did not start. The reason is above.");

/** Removes the container and returns whether it is gone. Docker may need a moment for it. */
async function remove(): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (!mayExist()) return true;
    spawnSync("docker", ["rm", "--force", name], {
      stdio: "ignore",
      timeout: 5000,
    });
    await sleep(500);
  }
  return !mayExist();
}

// Usually it is gone by now, but it would go on if only docker's client had ended.
if (!(await remove())) {
  console.error(`The factory container ${name} is still running.`);
  process.exitCode = 1;
}
