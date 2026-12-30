// What all scripts that use the factory image have to agree on.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Built by `build-image.ts` in every run and never published. */
export const IMAGE = "k-bot-factory";

/** Whether this is a Mac with Podman, which scripts/agent-container prefers there, too. */
const hasPodman = () =>
  process.platform === "darwin" &&
  spawnSync("podman", ["--version"], { stdio: "ignore" }).status === 0;

/** The program that builds images and starts containers. */
export const ENGINE =
  process.env["FACTORY_ENGINE"] ?? (hasPodman() ? "podman" : "docker");

/** On every container of the factory, so that the workflow and `build-ticket.ts` find those still
 * running. */
export const CONTAINER_LABEL = "k-bot-factory-container";

/** Exit code if the container did not run its command; also used by docker and the entrypoint. */
export const NOT_STARTED = 125;

/** The host that every container of a run but those of the relays may reach: for `npm ci` and new packages. */
export const NPM_REGISTRY = "registry.npmjs.org";

/** Where `agy` keeps its login in the image, and only its own user can read it. */
export const LOGIN_FOLDER = "/home/agy/.gemini";

/** The volume that keeps the login from one run to the next. Only containers for `agy` get it. */
export const LOGIN_VOLUME = "k-bot-factory-login";

/** The variable from which the image's entrypoint takes the hosts the container may reach. */
export function hostsVariable(hosts: string[]): string {
  return `FIREWALL_HOSTS=${hosts.join(" ")}`;
}

/** The folder with all scripts, from `main`. */
export const SCRIPTS_DIR = fileURLToPath(
  new URL("..", import.meta.url),
).replace(/\/$/, "");
