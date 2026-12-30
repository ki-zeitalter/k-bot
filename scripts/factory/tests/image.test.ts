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

async function run(
  script: string,
  problem?: Problem,
  agent = "fake",
  variables: Record<string, string> = {},
) {
  const docker = createDocker();
  const env = {
    RUNNER_TEMP: docker.dir,
    FACTORY_AGENT: agent,
    ...variables,
  };
  const { status, output } = await docker.start(process.execPath, [script], {
    env,
    problem,
  }).ended;
  return { status, output, docker };
}

test("the image has the versions that this checkout pins", async () => {
  const { status, docker } = await run(BUILD);

  expect(status).toBe(0);
  const callWith = (text: string) =>
    docker.calls().find((call) => call.includes(text)) ?? [];
  const factory = callWith("k-bot-factory");
  const pkg: { devDependencies: Record<string, string> } = JSON.parse(
    read("package.json"),
  );
  const playwright = `PLAYWRIGHT_VERSION=${pkg.devDependencies["@playwright/test"]}`;
  const base = callWith(
    `REPOWISE_SPEC=repowise==${read("scripts/repowise-version").trim()}`,
  );
  expect(base).toContain(playwright);
  expect(base).toContain(
    `CLAUDE_CODE_VERSION=${read(".devcontainer/factory/claude-code-version").trim()}`,
  );
  expect(factory).toContain(playwright);
  expect(factory).toContain(
    `AGY_VERSION=${read(".devcontainer/factory/agy-version").trim()}`,
  );
});

test("a failed build stops the run", async () => {
  const { status, docker } = await run(BUILD, "does not build");

  expect(status).not.toBe(0);
  // The factory image, which the run would use, is not built.
  expect(JSON.stringify(docker.calls())).not.toContain('"k-bot-factory"');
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
  expect(output).toContain("verify.sh ended with exit code 127");
  expect(docker.running()).toEqual([]);
});

test.each([
  ["claude", "api.anthropic.com registry.npmjs.org", ""],
  ["fake", "registry.npmjs.org", "api.anthropic.com"],
  ["gemini", "registry.npmjs.org", "api.anthropic.com"],
])(
  "the check confirms the access of the agent %s, and that other agents' APIs are blocked",
  async (agent, reachable, blocked) => {
    const { docker, output } = await run(CHECK, undefined, agent);

    // The placeholder is enough, because the check makes no model calls.
    expect(output).not.toContain("The relay did not start");
    const check = docker
      .calls()
      .find((call) => call.some((arg) => arg.endsWith("verify.sh")));
    expect(check).toContain(`FIREWALL_HOSTS=${reachable}`);
    expect(check?.slice(-3, -1)).toEqual([reachable, blocked]);
  },
);

const findCall = (calls: string[][], text: string) =>
  calls.find((call) => call.some((arg) => arg.endsWith(text))) ?? [];

test("the check starts the relay and confirms that the agent's container reaches it", async () => {
  const { docker } = await run(CHECK);

  const relay = findCall(docker.calls(), "/relay.ts");
  expect(relay).toContain("FIREWALL_HOSTS=generativelanguage.googleapis.com");
  expect(relay).toContain("--cap-add");
  expect(relay).toContain("k-bot-factory-container");
  const check = findCall(docker.calls(), "verify.sh");
  const [, address] =
    /^http:\/\/(127\.0\.0\.1:\d+)$/.exec(check.at(-1) ?? "") ?? [];
  expect(address).toBeDefined();
  expect(check).toContain(`FIREWALL_RELAY=${address}`);
  // Also after a failed check, as here.
  expect(docker.running()).toEqual([]);
});

test("before a run with assets, the check also starts the asset relay, and confirms that only this leads to fal.ai", async () => {
  const { docker } = await run(CHECK, undefined, "gemini", {
    FACTORY_MAKES_ASSETS: "true",
  });

  const hosts = "queue.fal.run api.fal.ai v3.fal.media v3b.fal.media";
  const relay = findCall(docker.calls(), "/asset-relay.ts");
  expect(relay).toContain(`FIREWALL_HOSTS=${hosts}`);
  const check = findCall(docker.calls(), "verify.sh");
  const [reachable, blocked, , url = ""] = check.slice(-4);
  expect(reachable).toBe("registry.npmjs.org");
  expect(blocked).toBe(`api.anthropic.com ${hosts}`);
  expect(check).toContain(`FIREWALL_ASSET_RELAY=${url.replace("http://", "")}`);
  expect(docker.running()).toEqual([]);
});

test.each(["", "false"])(
  "before a run without assets (%j), the check starts no asset relay",
  async (value) => {
    const { docker } = await run(CHECK, undefined, "gemini", {
      FACTORY_MAKES_ASSETS: value,
    });

    expect(findCall(docker.calls(), "/asset-relay.ts")).toEqual([]);
  },
);

test("the check starts no relay for an agent with access of its own", async () => {
  const { docker } = await run(CHECK, undefined, "claude");

  expect(findCall(docker.calls(), "/relay.ts")).toEqual([]);
  expect(findCall(docker.calls(), "verify.sh").at(-1)).toBe("");
});

test("the check needs an agent that exists", async () => {
  const { status, output } = await run(CHECK, undefined, "nobody");

  expect(status).not.toBe(0);
  expect(output).toContain("FACTORY_AGENT names no agent: nobody");
});
