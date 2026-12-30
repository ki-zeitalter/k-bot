// Which hosts the containers of a run may reach, and that verify.sh notices if it is not so.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { writeBashScript } from "./support/bash-script.ts";
import { createFactory } from "./support/factory.ts";
import { isAgent, isRelay } from "./support/relay-command.ts";
import { answerJson, modelAnswer, startApi } from "./support/relay.ts";

const DEVCONTAINER = new URL("../../../.devcontainer/", import.meta.url);

test.each([
  ["claude", ["api.anthropic.com", "registry.npmjs.org"]],
  ["fake", ["registry.npmjs.org"]],
  ["gemini", ["registry.npmjs.org"]],
])(
  "only the container of the agent %s reaches its API, all others only npm",
  async (agent, hosts) => {
    const factory = await createFactory();
    factory.push({ "fake-claude.json": JSON.stringify({ ending: "success" }) });
    const api = await startApi(
      answerJson(modelAnswer("Hi", { promptTokenCount: 10 })),
    );
    const { containers } = await factory.run({
      settings: {
        FACTORY_AGENT: agent,
        FACTORY_MODEL: agent === "gemini" ? "gemini-helium" : "claude-test-1",
        FAKE_GEMINI_API: api.url,
      },
    });

    expect(
      containers
        .filter(({ command }) => isAgent(command))
        .map((one) => one.hosts),
    ).toEqual([hosts]);
    // The relay has a test of its own.
    const others = containers.filter(
      (one) => !isAgent(one.command) && !isRelay(one.command),
    );
    const commands = others.map(({ command }) => command.join(" "));
    // Before the agent and for the checks.
    expect(commands.filter((command) => command === "npm ci")).toHaveLength(2);
    expect(commands.join()).toContain("check:all");
    for (const other of others)
      expect(other.hosts).toEqual(["registry.npmjs.org"]);
  },
);

/** The checks of verify.sh that failed, in a container that can open connections to `open`. */
function failedChecks(
  open: string[],
  reachable: string,
  blocked: string,
  relay = "",
  assetRelay = "",
  variables: Record<string, string> = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "factory-verify-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  // In the image, both are in the same folder.
  for (const file of ["factory/verify.sh", "verify-lib.sh"])
    copyFileSync(new URL(file, DEVCONTAINER), join(dir, basename(file)));
  // In these fakes, the IPv4 address of a host is made from its name.
  const address = `address() { local h; h=$(md5sum <<< "$1"); printf '10.%d.%d.%d' "0x\${h:0:2}" "0x\${h:2:2}" "0x\${h:4:2}"; }`;
  const fakes = {
    curl: `[[ "$1" == -4 ]] || exit 7
host=\${@: -1}; host=\${host#*://}
[[ " ${open.join(" ")} " == *" \${host%%/*} "* ]]`,
    getent: `${address}\necho "$(address "$2") STREAM $2"`,
    // Around every attempt to open a TCP connection; the address is the last but one argument.
    timeout: `${address}
for host in ${open.join(" ")}; do
  [[ "\${@: -2:1}" == "$(address "$host")" ]] && exit 0
done
exit 1`,
    ip: 'echo "default via 192.0.2.1 dev eth0"',
    npm: "true",
    claude: "true",
    repowise: "true",
  };
  for (const [name, body] of Object.entries(fakes))
    writeBashScript(join(dir, name), body);
  const { stdout } = spawnSync(
    "bash",
    [join(dir, "verify.sh"), dir, reachable, blocked, relay, assetRelay],
    {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: `${dir}:${process.env["PATH"]}`,
        IMAGE_CLAUDE_CODE_VERSION: "1",
        IMAGE_PLAYWRIGHT_VERSION: "1",
        ...variables,
      },
    },
  );
  // The other sections look at a real container.
  const network = stdout.split("Privileges")[0] ?? "";
  expect(network).toContain("PASS");
  return network.split("\n").filter((line) => line.includes("FAIL"));
}

const NPM = "registry.npmjs.org";
const API = "api.example.com";

test("verify.sh passes if exactly the agent's hosts are reachable", () => {
  expect(failedChecks([NPM, API], `${API} ${NPM}`, "api.other.com")).toEqual(
    [],
  );
  expect(failedChecks([NPM], NPM, API)).toEqual([]);
});

test("verify.sh fails if a host of the agent is blocked", () => {
  const failed = failedChecks([NPM], `${API} ${NPM}`, "");

  expect(failed).toEqual([
    expect.stringContaining("api.example.com is reachable"),
  ]);
});

test("verify.sh fails if the API of another agent is reachable", () => {
  const failed = failedChecks([NPM, API], NPM, API);

  expect(failed).toEqual([
    expect.stringContaining("api.example.com is blocked"),
  ]);
});

test.each(["generativelanguage.googleapis.com", "play.googleapis.com"])(
  "verify.sh fails if the agent's container reaches %s, whatever the agent",
  (host) => {
    expect(failedChecks([NPM, host], NPM, "")).toEqual([
      expect.stringContaining(`${host} is blocked`),
    ]);
  },
);

test("verify.sh checks that the relay is reachable, if there is one", () => {
  const relay = "172.17.0.2:8080";

  expect(failedChecks([NPM, relay], NPM, "", `http://${relay}`)).toEqual([]);
  expect(failedChecks([NPM], NPM, "", `http://${relay}`)).toEqual([
    expect.stringContaining("the relay is reachable"),
  ]);
});

test("verify.sh checks that commands find and reach the asset relay, if there is one", () => {
  const relay = "172.17.0.3:8080";
  const url = `http://${relay}`;
  const found = { ASSET_RELAY_URL: url };
  const check = (open: string[], variables: Record<string, string>) =>
    failedChecks([NPM, ...open], NPM, "", "", url, variables);

  expect(check([relay], found)).toEqual([]);
  expect(check([], found)).toEqual([
    expect.stringContaining("the asset relay is reachable"),
  ]);
  expect(check([relay], {})).toEqual([
    expect.stringContaining("commands find the asset relay"),
  ]);
});
