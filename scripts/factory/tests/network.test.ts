// Which hosts the containers of a run may reach, and that verify.sh notices if it is not so.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { createFactory } from "./support/factory.ts";

const DEVCONTAINER = new URL("../../../.devcontainer/", import.meta.url);

type Container = { command: string[]; hosts: string[] };

const isAgent = ({ command }: Container) =>
  command.some((arg) => arg.endsWith("/adapter.ts"));

test.each([
  ["claude", ["api.anthropic.com", "registry.npmjs.org"]],
  ["fake", ["registry.npmjs.org"]],
])(
  "only the container of the agent %s reaches its API, all others only npm",
  async (agent, hosts) => {
    const factory = await createFactory();
    factory.push({ "fake-claude.json": JSON.stringify({ ending: "success" }) });
    const { containers } = await factory.run({
      settings: { FACTORY_AGENT: agent, FACTORY_MODEL: "claude-test-1" },
    });

    expect(containers.filter(isAgent).map((one) => one.hosts)).toEqual([hosts]);
    const others = containers.filter((one) => !isAgent(one));
    const commands = others.map(({ command }) => command.join(" "));
    // Before the agent and for the checks.
    expect(commands.filter((command) => command === "npm ci")).toHaveLength(2);
    expect(commands.join()).toContain("check:all");
    for (const other of others)
      expect(other.hosts).toEqual(["registry.npmjs.org"]);
  },
);

/** The checks of verify.sh that failed, in a container that can open connections to `open`. */
function failedChecks(open: string[], reachable: string, blocked: string) {
  const dir = mkdtempSync(join(tmpdir(), "factory-verify-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  // In the image, both are in the same folder.
  for (const file of ["factory/verify.sh", "verify-lib.sh"])
    copyFileSync(new URL(file, DEVCONTAINER), join(dir, basename(file)));
  // In these fakes, the IPv4 address of a host is made from its name.
  const address = `address() { local h; h=$(md5sum <<< "$1"); printf '10.%d.%d.%d' "0x\${h:0:2}" "0x\${h:2:2}" "0x\${h:4:2}"; }`;
  const fakes = {
    curl: `[[ "$1" == -4 ]] || exit 7
host=\${@: -1}; host=\${host#https://}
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
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`, {
      mode: 0o755,
    });
  const { stdout } = spawnSync(
    "bash",
    [join(dir, "verify.sh"), dir, reachable, blocked],
    {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: `${dir}:${process.env["PATH"]}`,
        IMAGE_CLAUDE_CODE_VERSION: "1",
        IMAGE_PLAYWRIGHT_VERSION: "1",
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
