import { fileURLToPath } from "node:url";
import { expect, test, vi } from "vitest";
import { createDocker, type Problem } from "./support/docker.ts";

vi.setConfig({ testTimeout: 30_000 });

const START = fileURLToPath(new URL("../container.ts", import.meta.url));
const SCRIPTS = fileURLToPath(new URL("../..", import.meta.url)).replace(
  /\/$/,
  "",
);

function startContainer(
  command: string[],
  options: { env?: Record<string, string>; problem?: Problem } = {},
) {
  const docker = createDocker();
  const names = Object.keys(options.env ?? {}).flatMap((name) => [
    "--env",
    name,
  ]);
  const container = docker.start(
    START,
    ["--mount", docker.dir, "--cwd", docker.dir, ...names, "--", ...command],
    options,
  );
  return { docker, ...container };
}

test("the container sees one writable folder and the scripts, and has the firewall", async () => {
  const { docker, ended } = startContainer(["true", "--flag"]);
  expect((await ended).status).toBe(0);

  const run = docker.calls().find(([command]) => command === "run") ?? [];
  const valuesOf = (name: string) =>
    run.filter((_, index) => run[index - 1] === name);
  expect(valuesOf("--mount")).toEqual([
    `type=bind,source=${docker.dir},target=${docker.dir}`,
    `type=bind,source=${SCRIPTS},target=${SCRIPTS},readonly`,
  ]);
  expect(run).not.toContain("--volume");
  expect(valuesOf("--workdir")).toEqual([docker.dir]);
  expect(valuesOf("--cap-add")).toEqual(["NET_ADMIN"]);
  expect(valuesOf("--security-opt")).toEqual(["no-new-privileges:true"]);
  expect(run.slice(-3)).toEqual(["k-bot-factory", "true", "--flag"]);
});

test("variables are passed on by name, so that no value is in the arguments", async () => {
  const { docker, ended } = startContainer(["true"], {
    env: { MODEL_KEY: "secret-value" },
  });
  await ended;

  const calls = JSON.stringify(docker.calls());
  expect(calls).toContain('"--env","MODEL_KEY"');
  expect(calls).not.toContain("secret-value");
});

test("the firewall gets the hosts of this container", async () => {
  const docker = createDocker();
  const hosts = ["--host", "api.example.com", "--host", "registry.npmjs.org"];
  const folders = ["--mount", docker.dir, "--cwd", docker.dir];
  const { ended } = docker.start(START, [...folders, ...hosts, "--", "true"]);
  expect((await ended).status).toBe(0);

  expect(JSON.stringify(docker.calls())).toContain(
    '"--env","FIREWALL_HOSTS=api.example.com registry.npmjs.org"',
  );
});

/** What the firewall of a container started with these options gets, apart from the hosts. */
async function variablesOf(...options: string[]) {
  const docker = createDocker();
  const folders = ["--mount", docker.dir, "--cwd", docker.dir];
  await docker.start(START, [...folders, ...options, "--", "true"]).ended;
  return docker
    .calls()
    .flat()
    .filter((arg) => /^FIREWALL_(RELAY|INBOUND_PORT)=/.test(arg));
}

test("only the containers that ask for it reach the relay or accept connections", async () => {
  expect(await variablesOf()).toEqual([]);
  expect(await variablesOf("--relay", "172.17.0.2:8080")).toEqual([
    "FIREWALL_RELAY=172.17.0.2:8080",
  ]);
  expect(await variablesOf("--inbound-port", "8080")).toEqual([
    "FIREWALL_INBOUND_PORT=8080",
  ]);
});

test("it ends with the exit code of the command", async () => {
  const { ended } = startContainer(["bash", "-c", "exit 7"]);

  expect((await ended).status).toBe(7);
});

test("a container that does not start is no success and is named in the log", async () => {
  const { ended } = startContainer(["true"], { problem: "does not start" });

  const { status, output } = await ended;
  expect(status).toBe(125);
  expect(output).toContain("The factory container did not start");
});

test.each([undefined, "starts slowly"] as const)(
  "a stop signal ends the container before the program ends (problem: %s)",
  async (problem) => {
    const { docker, ended, kill } = startContainer(["sleep", "60"], {
      problem,
    });
    const isStarting = () =>
      docker.calls().some(([command]) => command === "run");
    await vi.waitUntil(
      () => (problem ? isStarting() : docker.running().length > 0),
      { timeout: 10_000 },
    );
    kill();

    expect((await ended).status).toBe(137);
    expect(docker.running()).toEqual([]);
  },
);

test("a container that goes on without its docker command is stopped", async () => {
  const { docker, ended } = startContainer(["sleep", "60"], {
    problem: "loses its client",
  });

  expect((await ended).status).not.toBe(0);
  expect(docker.running()).toEqual([]);
});

test("a container that cannot be stopped is no success and is named in the log", async () => {
  // Its docker command ends with 0, as if all were well.
  const { ended } = startContainer(["sleep", "3"], {
    problem: "cannot be stopped",
  });

  const { status, output } = await ended;
  expect(status).not.toBe(0);
  expect(output).toContain("is still running");
});
