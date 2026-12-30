import { join } from "node:path";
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
    .filter((arg) => /^FIREWALL_(RELAY|ASSET_RELAY|INBOUND_PORT)=/.test(arg));
}

test("only the containers that ask for it reach the relay or accept connections", async () => {
  expect(await variablesOf()).toEqual([]);
  expect(await variablesOf("--relay", "172.17.0.2:8080")).toEqual([
    "FIREWALL_RELAY=172.17.0.2:8080",
  ]);
  expect(await variablesOf("--asset-relay", "172.17.0.3:8080")).toEqual([
    "FIREWALL_ASSET_RELAY=172.17.0.3:8080",
  ]);
  expect(await variablesOf("--inbound-port", "8080")).toEqual([
    "FIREWALL_INBOUND_PORT=8080",
  ]);
});

/** The networks that a container started with these options asks for. */
async function networksOf(...options: string[]) {
  const docker = createDocker();
  const folders = ["--mount", docker.dir, "--cwd", docker.dir];
  await docker.start(START, [...folders, ...options, "--", "true"]).ended;
  const args = docker.calls().find(([command]) => command === "run") ?? [];
  return args.filter((_, index) => args[index - 1] === "--network");
}

test("containers that have to reach each other share a network, which Podman does not do by itself", async () => {
  expect(await networksOf()).toEqual([]);
  expect(await networksOf("--relay", "10.88.0.2:8080")).toEqual(["bridge"]);
  expect(await networksOf("--asset-relay", "10.88.0.3:8080")).toEqual([
    "bridge",
  ]);
  expect(await networksOf("--inbound-port", "8080")).toEqual(["bridge"]);
});

/** The mounts and the variables for the login of a container started with these options. */
async function loginOptionsOf(...options: string[]) {
  const docker = createDocker();
  const folders = ["--mount", docker.dir, "--cwd", docker.dir];
  await docker.start(START, [...folders, ...options, "--", "true"]).ended;
  const args = docker.calls().find(([command]) => command === "run") ?? [];
  return {
    dir: docker.dir,
    // Without the two that every container has.
    mounts: args.filter((_, index) => args[index - 1] === "--mount").slice(2),
    variables: args.filter((arg) => arg.startsWith("LOGIN_")),
  };
}

test("a container without a login gets none of its volume, hosts or mounts", async () => {
  expect(await loginOptionsOf("--login-volume", "login")).toMatchObject({
    mounts: [],
    variables: [],
  });
});

test("a container with a login gets its volume", async () => {
  const { dir, mounts, variables } = await loginOptionsOf(
    "--login-host",
    "a.example.com",
    "--login-host",
    "b.example.com",
    "--login-volume",
    "login",
  );

  expect(mounts).toEqual(["type=volume,source=login,target=/home/agy/.gemini"]);
  expect(variables).toEqual([
    "LOGIN_HOSTS=a.example.com b.example.com",
    `LOGIN_SHARED=${dir}`,
    `LOGIN_PROXY=${SCRIPTS}/factory/login/proxy.ts`,
  ]);
});

test("a login without a volume ends with its container", async () => {
  const { mounts } = await loginOptionsOf("--login-host", "a.example.com");

  expect(mounts).toEqual(["type=tmpfs,target=/home/agy/.gemini"]);
});

test("a folder can be read-only inside the writable one", async () => {
  const { mounts } = await loginOptionsOf("--read-only", "/repo/.agents");

  expect(mounts).toEqual([
    "type=bind,source=/repo/.agents,target=/repo/.agents,readonly",
  ]);
});

test("nobody can move a folder around a read-only one, because each is a mount", async () => {
  const docker = createDocker();
  const repo = join(docker.dir, "repo");
  const folders = ["--mount", docker.dir, "--cwd", docker.dir];
  const readOnly = [".agents", ".agent"].flatMap((name) => [
    "--read-only",
    join(repo, name),
  ]);
  const login = ["--login-host", "a.example.com"];
  await docker.start(START, [...folders, ...readOnly, ...login, "--", "true"])
    .ended;

  const args = docker.calls().find(([command]) => command === "run") ?? [];
  const mounts = args.filter((arg) => arg.includes(`target=${repo}`));
  expect(mounts).toEqual([
    `type=bind,source=${repo},target=${repo}`,
    `type=bind,source=${repo}/.agents,target=${repo}/.agents,readonly`,
    `type=bind,source=${repo}/.agent,target=${repo}/.agent,readonly`,
  ]);
  // The container checks them before `agy` starts.
  expect(args).toContain(`LOGIN_READ_ONLY=${repo}/.agents:${repo}/.agent`);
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
