import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, vi } from "vitest";
import { createDocker, type Problem } from "./support/docker.ts";

vi.setConfig({ testTimeout: 30_000 });

const BUILD = fileURLToPath(new URL("../build-image.ts", import.meta.url));
const CHECK = fileURLToPath(new URL("../check-image.ts", import.meta.url));

function read(path: string): string {
  return readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
}

async function run(script: string, problem?: Problem) {
  const docker = createDocker();
  const env = { RUNNER_TEMP: docker.dir };
  const { status, output } = await docker.start(
    process.execPath,
    [script],
    { env, problem },
  ).ended;
  return { status, output, docker };
}

test("the image has the versions that this checkout pins", async () => {
  const { status, docker } = await run(BUILD);

  expect(status).toBe(0);
  const [base = [], factory = []] = docker.calls();
  const pkg: { devDependencies: Record<string, string> } = JSON.parse(
    read("package.json"),
  );
  const playwright = `PLAYWRIGHT_VERSION=${pkg.devDependencies["@playwright/test"]}`;
  expect(base).toContain(playwright);
  expect(base).toContain(
    `REPOWISE_SPEC=repowise==${read("scripts/repowise-version").trim()}`,
  );
  expect(base).toContain(
    `CLAUDE_CODE_VERSION=${read(".devcontainer/factory/claude-code-version").trim()}`,
  );
  expect(factory).toContain(playwright);
  expect(factory).toContain("k-bot-factory");
});

test("a failed build stops the run", async () => {
  const { status, docker } = await run(BUILD, "does not build");

  expect(status).not.toBe(0);
  expect(docker.calls()).toHaveLength(1);
});

test("the image is refused if it starts without its firewall", async () => {
  const { status, output } = await run(CHECK, "starts without the firewall");

  expect(status).not.toBe(0);
  expect(output).toContain("started without the firewall");
});

test("the image is refused if the check inside it fails", async () => {
  // The fake container has no verify.sh, so starting it fails.
  const { status, output, docker } = await run(CHECK);

  expect(status).not.toBe(0);
  expect(output).toContain("does not start without the firewall");
  expect(JSON.stringify(docker.calls())).toContain("verify.sh");
});
