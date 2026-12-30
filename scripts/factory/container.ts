#!/usr/bin/env node
// Runs one command in a new factory container, as the program for FACTORY_SANDBOX; the contract is
// in sandbox.ts. The image's entrypoint sets up the firewall before it starts the command.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import {
  CONTAINER_LABEL,
  ENGINE,
  hostsVariable,
  IMAGE,
  LOGIN_FOLDER,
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
    "asset-relay": { type: "string" },
    "inbound-port": { type: "string" },
    "read-only": { type: "string", multiple: true, default: [] },
    "login-host": { type: "string", multiple: true, default: [] },
    "login-volume": { type: "string" },
    // Not in the contract: for google-login.ts, which a person uses.
    interactive: { type: "boolean", default: false },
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

/**
 * Containers that talk to each other need a network in common. Docker's standard is this one, but
 * Podman's gives each container a network of its own.
 */
const network =
  values.relay || values["asset-relay"] || values["inbound-port"]
    ? ["--network", "bridge"]
    : [];

const readOnly = values["read-only"];

/**
 * The folders between `--mount` and the read-only ones, from the outside in. They are mounts of their
 * own, although they stay writable, because nobody can move a mount: otherwise, a command could move
 * the repo away, together with the read-only folder in it, and create another one.
 */
function foldersAround(paths: string[]): string[] {
  const folders = new Set<string>();
  for (const path of paths)
    for (
      let folder = dirname(path);
      folder.startsWith(`${mount}/`);
      folder = dirname(folder)
    )
      folders.add(folder);
  return [...folders].toSorted((a, b) => a.length - b.length);
}

/** The arguments for a container in which `agy` may have a login; see login/start.sh in the image. */
function loginOptions(): string[] {
  const { "login-host": hosts, "login-volume": volume } = values;
  if (hosts.length === 0) return [];
  const variables = {
    LOGIN_HOSTS: hosts.join(" "),
    LOGIN_SHARED: mount,
    LOGIN_PROXY: `${SCRIPTS_DIR}/factory/login/proxy.ts`,
    ...(readOnly.length > 0 && { LOGIN_READ_ONLY: readOnly.join(":") }),
  };
  return [
    ...Object.entries(variables).flatMap(([variable, value]) => [
      "--env",
      `${variable}=${value}`,
    ]),
    // Always a mount, so that `agy` cannot move the folder away; login/start.sh relies on it.
    "--mount",
    volume
      ? `type=volume,source=${volume},target=${LOGIN_FOLDER}`
      : `type=tmpfs,target=${LOGIN_FOLDER}`,
  ];
}

/** Whether the container exists. If docker does not answer, it might. */
function mayExist(): boolean {
  const { status, stdout } = spawnSync(
    ENGINE,
    ["ps", "--all", "--quiet", "--filter", `name=${name}`],
    { encoding: "utf8", timeout: 5000 },
  );
  return status !== 0 || stdout.trim() !== "";
}

const client = spawn(
  ENGINE,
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
    ...(values.interactive ? ["--interactive", "--tty"] : []),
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
    ...foldersAround(readOnly).flatMap((path) => [
      "--mount",
      `type=bind,source=${path},target=${path}`,
    ]),
    ...readOnly.flatMap((path) => [
      "--mount",
      `type=bind,source=${path},target=${path},readonly`,
    ]),
    ...loginOptions(),
    ...network,
    "--workdir",
    cwd,
    "--env",
    hostsVariable(values.host),
    ...firewallOption("FIREWALL_RELAY", values.relay),
    ...firewallOption("FIREWALL_ASSET_RELAY", values["asset-relay"]),
    ...firewallOption("FIREWALL_INBOUND_PORT", values["inbound-port"]),
    // Only the names: docker takes the values from its own environment.
    ...values.env.flatMap((variable) => ["--env", variable]),
    IMAGE,
    ...command,
  ],
  { stdio: [values.interactive ? "inherit" : "ignore", "inherit", "inherit"] },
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
    spawnSync(ENGINE, ["kill", name], { stdio: "ignore", timeout: 5000 });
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
    spawnSync(ENGINE, ["rm", "--force", name], {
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
