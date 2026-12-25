// Checks the factory image before it gets a ticket: that no container starts without the firewall,
// and from the inside what .devcontainer/factory/verify.sh lists.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { requireEnv } from "./actions.ts";
import { CONTAINER_LABEL, IMAGE, NOT_STARTED, SCRIPTS_DIR } from "./image.ts";

const VERIFY = "/usr/local/lib/agent-container/verify.sh";

/** Without the permission NET_ADMIN, the entrypoint cannot set up the firewall. */
function checkFirewallIsRequired(): void {
  console.log("Starting a container that cannot set up its firewall:");
  const { status, error } = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--name",
      "k-bot-factory-without-firewall",
      "--label",
      CONTAINER_LABEL,
      "--pull",
      "never",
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

function checkInside(): void {
  console.log("Checking the container from the inside:");
  const folder = mkdtempSync(join(requireEnv("RUNNER_TEMP"), "check-image-"));
  const { status, error } = spawnSync(
    fileURLToPath(new URL("container.ts", import.meta.url)),
    ["--mount", folder, "--cwd", folder, "--", VERIFY, SCRIPTS_DIR],
    { stdio: "inherit" },
  );
  rmSync(folder, { recursive: true, force: true });
  if (error) throw error;
  if (status !== 0)
    throw new Error("The factory container failed its check; see above.");
}

checkFirewallIsRequired();
checkInside();
