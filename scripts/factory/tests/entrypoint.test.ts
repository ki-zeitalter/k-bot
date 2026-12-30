// The entrypoint of the factory image, run as a process. The firewall script and `setpriv`, which
// gives up root, are replaced by fakes that write to a log.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";
import { writeBashScript } from "./support/bash-script.ts";

const ENTRYPOINT = fileURLToPath(
  new URL("../../../.devcontainer/factory/entrypoint.sh", import.meta.url),
);

function runEntrypoint(
  firewallStatus: number,
  command: string[],
  variables: Record<string, string> = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "factory-entrypoint-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const logFile = join(dir, "log");

  copyFileSync(ENTRYPOINT, join(dir, "entrypoint.sh"));
  // The list of the Agent Dev Container, which the factory image inherits.
  const allowlist = join(dir, "firewall-allowlist.txt");
  writeFileSync(allowlist, "github.com\n");
  writeBashScript(
    join(dir, "firewall.sh"),
    `echo "firewall $1:" $(cat ${allowlist}) >> ${logFile}
[[ "$1" == init ]] && echo "relay '\${FIREWALL_RELAY-unset}', asset relay '\${FIREWALL_ASSET_RELAY-unset}', inbound '\${FIREWALL_INBOUND_PORT-unset}'" >> ${logFile}
exit ${firewallStatus}`,
  );
  writeBashScript(
    join(bin, "setpriv"),
    `echo "setpriv $*" >> ${logFile}
while [[ "$1" == --* ]]; do shift; done
exec "$@"`,
  );
  writeBashScript(join(bin, "id"), "echo 1001");
  mkdirSync(join(dir, "login"));
  writeBashScript(
    join(dir, "login", "start.sh"),
    `echo "login start: $*" >> ${logFile}; exit 9`,
  );

  const { status, stdout, stderr } = spawnSync(
    join(dir, "entrypoint.sh"),
    command,
    {
      encoding: "utf8",
      env: { PATH: `${bin}:${process.env["PATH"]}`, ...variables },
    },
  );
  const log = readFileSync(logFile, "utf8").trim().split("\n");
  return { status, stdout, stderr, log };
}

test("the command runs without privileges once the firewall is up, and its exit code counts", () => {
  const { status, stdout, log } = runEntrypoint(0, [
    "bash",
    "-c",
    'echo "in $HOME"; exit 7',
  ]);

  expect(status).toBe(7);
  expect(stdout).toContain("in /home/dev");
  expect(log[0]).toBe("firewall init:");
  expect(log[2]).toMatch(
    /^setpriv --reuid=1001 --regid=1001 --clear-groups --inh-caps=-all /,
  );
});

test("without the firewall the command does not run", () => {
  const { status, stdout, stderr, log } = runEntrypoint(1, ["echo", "ran"]);

  expect(status).toBe(125);
  expect(stdout).not.toContain("ran");
  expect(stderr).toContain("the firewall did not start");
  expect(log.join("\n")).not.toContain("setpriv");
});

test("the firewall allows the hosts of this container and no others", () => {
  const { stdout, log } = runEntrypoint(0, ["env"], {
    FIREWALL_HOSTS: "api.example.com registry.npmjs.org",
  });

  expect(log[0]).toBe("firewall init: api.example.com registry.npmjs.org");
  expect(stdout).not.toContain("FIREWALL_HOSTS");
});

test("a container without hosts does not get those of the Agent Dev Container", () => {
  const { log } = runEntrypoint(0, ["true"]);

  expect(log[0]).toBe("firewall init:");
});

test("the firewall gets the relays and the inbound port, but the command does not see them", () => {
  const { stdout, log } = runEntrypoint(0, ["env"], {
    FIREWALL_RELAY: "172.17.0.2:8080",
    FIREWALL_ASSET_RELAY: "172.17.0.3:8080",
    FIREWALL_INBOUND_PORT: "8080",
  });

  expect(log[1]).toBe(
    "relay '172.17.0.2:8080', asset relay '172.17.0.3:8080', inbound '8080'",
  );
  expect(stdout).not.toContain("FIREWALL_");
});

test("the command finds the asset relay in a variable, but only if there is one", () => {
  const withRelay = runEntrypoint(0, ["env"], {
    FIREWALL_ASSET_RELAY: "172.17.0.3:8080",
  });
  expect(withRelay.stdout).toContain(
    "ASSET_RELAY_URL=http://172.17.0.3:8080\n",
  );

  expect(runEntrypoint(0, ["env"]).stdout).not.toContain("ASSET_RELAY_URL");
});

test("nobody can connect to a container that did not ask for it", () => {
  const { log } = runEntrypoint(0, ["true"]);

  // Unset would open the port of the Agent Dev Container.
  expect(log[1]).toBe("relay '', asset relay '', inbound ''");
});

test("a container that may have a login is left to the script that protects it", () => {
  const { status, log } = runEntrypoint(0, ["agy", "--print"], {
    LOGIN_HOSTS: "a.example.com",
  });

  expect(status).toBe(9);
  expect(log).toEqual(["login start: agy --print"]);
});
