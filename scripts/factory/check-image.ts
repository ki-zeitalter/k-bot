// Checks the factory image before it gets a ticket: that no container starts without the firewall,
// and from the inside what .devcontainer/factory/verify.sh lists, with the network access of the
// agent that FACTORY_AGENT names, and with the asset relay if FACTORY_MAKES_ASSETS is `true`. It does
// not start a container for a login: there, .devcontainer/factory/login/start.sh checks the protection
// itself, each time.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { requireEnv } from "./actions.ts";
import { AGENTS, hostsOf, selectedAgent, usesRelay } from "./agents.ts";
import { FAL_HOSTS, startAssetRelay } from "./asset-relay/start.ts";
import {
  CONTAINER_LABEL,
  ENGINE,
  hostsVariable,
  IMAGE,
  NPM_REGISTRY,
  NOT_STARTED,
  SCRIPTS_DIR,
} from "./image.ts";
import { startRelay, type Relay } from "./relay/start.ts";
import { runInSandbox } from "./sandbox.ts";

const VERIFY = "/usr/local/lib/agent-container/verify.sh";

/**
 * The workflow stops this whole step after 9 minutes. That has to be more than this limit and those
 * for the container without a firewall (1 minute) and for starting and stopping each relay (1.5).
 */
const VERIFY_LIMIT_MS = 4 * 60_000;

// What the run script gets from the workflow. The relays need no real keys and limits here, because
// this check makes no model calls and no asset requests.
process.env["FACTORY_SANDBOX"] = fileURLToPath(
  new URL("container.ts", import.meta.url),
);
process.env["FACTORY_MODEL_KEY"] = "no-key-for-the-check";
process.env["FACTORY_SPEND_LIMIT_USD"] = "1000000.01";
process.env["FACTORY_FAL_KEY"] = "no-fal-key-for-the-check";
process.env["FACTORY_ASSET_LIMIT_USD"] = "1000000.01";

/** Without the permission NET_ADMIN, the entrypoint cannot set up the firewall. */
function checkFirewallIsRequired(): void {
  console.log("Starting a container that cannot set up its firewall:");
  const { status, error } = spawnSync(
    ENGINE,
    [
      "run",
      "--rm",
      "--name",
      "k-bot-factory-without-firewall",
      "--label",
      CONTAINER_LABEL,
      "--pull",
      "never",
      // So that the missing permission is the only reason not to start.
      "--env",
      hostsVariable([NPM_REGISTRY]),
      IMAGE,
      "true",
    ],
    { stdio: "inherit", timeout: 60_000 },
  );
  if (error) throw error;
  if (status === 0)
    throw new Error("A container started without the firewall.");
  if (status !== NOT_STARTED)
    throw new Error(`Expected exit code ${NOT_STARTED}, got ${status}.`);
  console.log("As it should be, it does not start without the firewall.");
}

async function checkInside(
  reachable: string[],
  blocked: string[],
  relay: Relay | undefined,
  assetRelay: Relay | undefined,
): Promise<void> {
  console.log("Checking the container from the inside:");
  const folder = createFolder();
  const result = await runInSandbox({
    mount: folder,
    cwd: folder,
    hosts: reachable,
    ...(relay && { relay: relay.address }),
    ...(assetRelay && { assetRelay: assetRelay.address }),
    command: [
      VERIFY,
      SCRIPTS_DIR,
      reachable.join(" "),
      blocked.join(" "),
      relay?.url ?? "",
      ...(assetRelay ? [assetRelay.url] : []),
    ],
    timeLimitMs: VERIFY_LIMIT_MS,
  });
  rmSync(folder, { recursive: true, force: true });
  if (result.ended !== "by itself" || result.exitCode !== 0)
    throw new Error("The factory container failed its check; see above.");
}

function createFolder(): string {
  return mkdtempSync(join(requireEnv("RUNNER_TEMP"), "check-image-"));
}

const agent = selectedAgent();
const makesAssets = process.env["FACTORY_MAKES_ASSETS"] === "true";
const reachable = [...hostsOf(agent), NPM_REGISTRY];
const blocked = [
  ...[...AGENTS.values()]
    .flatMap(hostsOf)
    .filter((host) => !reachable.includes(host)),
  // Only then, so that no other run depends on whether these can be looked up.
  ...(makesAssets ? FAL_HOSTS : []),
];
checkFirewallIsRequired();
let relay: Relay | undefined;
let assetRelay: Relay | undefined;
try {
  if (usesRelay(agent)) relay = await startRelay(createFolder());
  if (makesAssets) assetRelay = await startAssetRelay(createFolder());
  await checkInside(reachable, blocked, relay, assetRelay);
} finally {
  await relay?.stop();
  await assetRelay?.stop();
}
