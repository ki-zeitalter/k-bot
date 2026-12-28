// Builds the factory image from this checkout: the Agent Dev Container's image with pinned
// versions, and on top of it what is different in the factory. Needs docker or podman, and open network.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE, IMAGE } from "./image.ts";

const BASE_IMAGE = "k-bot-agent-base";
const ROOT = fileURLToPath(new URL("../..", import.meta.url));

function read(path: string): string {
  return readFileSync(join(ROOT, path), "utf8").trim();
}

/** The installed version decides which Chromium the tests need, so it comes from the lockfile. */
function playwrightVersion(): string {
  const lock: { packages: Record<string, { version?: string }> } = JSON.parse(
    read("package-lock.json"),
  );
  const version = lock.packages["node_modules/@playwright/test"]?.version;
  if (!version) throw new Error("Playwright is not in package-lock.json.");
  return version;
}

function build(image: string, folder: string, args: Record<string, string>) {
  console.log(`Building ${image} with ${JSON.stringify(args)}`);
  const { status, error } = spawnSync(
    ENGINE,
    [
      "build",
      ...Object.entries(args).flatMap(([name, value]) => [
        "--build-arg",
        `${name}=${value}`,
      ]),
      "--tag",
      image,
      join(ROOT, folder),
    ],
    { stdio: "inherit" },
  );
  if (error) throw error;
  if (status !== 0) throw new Error(`Building ${image} failed; see above.`);
}

const versions = {
  CLAUDE_CODE_VERSION: read(".devcontainer/factory/claude-code-version"),
  PLAYWRIGHT_VERSION: playwrightVersion(),
};
build(BASE_IMAGE, ".devcontainer", {
  ...versions,
  REPOWISE_SPEC: `repowise==${read("scripts/repowise-version")}`,
  // The files that the container and the runner share belong to the runner's user.
  USER_UID: String(process.getuid?.()),
  USER_GID: String(process.getgid?.()),
});
build(IMAGE, ".devcontainer/factory", {
  ...versions,
  AGY_VERSION: read(".devcontainer/factory/agy-version"),
  BASE_IMAGE,
});
