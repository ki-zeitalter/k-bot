// Whole runs with an agent that sends its model calls through the relay. The relay is the real one;
// the Gemini API and the containers are stand-ins.
import { expect, test } from "vitest";
import {
  DUMMY_MODEL_KEY,
  DUMMY_SPEND_LIMIT,
} from "../agents/fake/fake-agent.ts";
import { SCRIPT_FILE, type Script } from "../agents/fake/scenarios/scripted.ts";
import { createFactory, type RunOptions } from "./support/factory.ts";
import { isRelay } from "./support/relay-command.ts";
import {
  answerJson,
  modelAnswer,
  startApi,
  type Usage,
} from "./support/relay.ts";

const SECRETS = ["FACTORY_MODEL_KEY", "FACTORY_SPEND_LIMIT_USD"];
const NPM = "registry.npmjs.org";

const isAgent = (command: string[]) =>
  command.some((arg) => arg.endsWith("/adapter.ts"));

async function runWithRelay(
  options: RunOptions & { usage?: Usage; script?: Script } = {},
) {
  const { usage, script, settings, ...others } = options;
  const api = await startApi(answerJson(modelAnswer("Hi", usage)));
  const factory = await createFactory();
  if (script) factory.push({ [SCRIPT_FILE]: JSON.stringify(script) });
  const run = await factory.run({
    scenario: script ? "scripted" : "calls-relay",
    settings: { FAKE_GEMINI_API: api.url, ...settings },
    ...others,
  });
  const [comment] = factory.github.comments;
  return { api, factory, run, comment: comment?.body ?? "" };
}

type Run = Awaited<ReturnType<typeof runWithRelay>>["run"];

/** The one relay of a run started after the installation and ended before the checks. */
function expectRelayOnlyForAgent({ containerEvents }: Run): void {
  const events = containerEvents.map(({ event, command }) => {
    if (isRelay(command)) return `relay ${event}`;
    if (isAgent(command)) return `agent ${event}`;
    return "other";
  });
  const first = events.indexOf("relay started");
  expect(first).toBeGreaterThan(0);
  expect(events.filter((event) => event !== "other")).toEqual([
    "relay started",
    "agent started",
    "agent ended",
    "relay ended",
  ]);
  // Nothing else runs in between.
  expect(events.slice(first, first + 4)).not.toContain("other");
}

/** A command that would keep the agent busy for longer than any test takes. */
const HANGS: Script = {
  steps: [{ files: { "notes.txt": "Notes\n" } }, { run: "sleep 300" }],
};

test("an agent's model calls go through the relay, which adds the real key", async () => {
  const { api, factory, run } = await runWithRelay({
    usage: { promptTokenCount: 10, candidatesTokenCount: 2 },
  });

  expect(factory.github.pullRequests).toHaveLength(1);
  expect(api.requests.length).toBeGreaterThan(0);
  for (const { headers } of api.requests)
    expect(headers["x-goog-api-key"]).toBe(DUMMY_MODEL_KEY);
  expect(run.readAttachment("transcript.txt")).toContain(
    "The relay answered 200",
  );
  expectRelayOnlyForAgent(run);
});

test("only the relay's container gets the key and the spend limit, and reaches Google", async () => {
  const { run } = await runWithRelay({ usage: { promptTokenCount: 10 } });

  const relays = run.containers.filter(({ command }) => isRelay(command));
  expect(relays).toHaveLength(1);
  const [relay] = relays;
  expect(relay).toMatchObject({
    env: SECRETS,
    hosts: ["generativelanguage.googleapis.com"],
  });
  // The report is out of the agent's reach.
  const report = relay?.command[relay.command.indexOf("--report") + 1] ?? "";
  expect(report.startsWith(`${relay?.mount}/`)).toBe(true);

  const others = run.containers.filter(({ command }) => !isRelay(command));
  for (const { env, hosts, mount, inboundPort } of others) {
    expect(env.filter((name) => SECRETS.includes(name))).toEqual([]);
    expect(hosts).toEqual([NPM]);
    expect(inboundPort).toBeUndefined();
    expect(`${relay?.mount}/`.startsWith(`${mount}/`)).toBe(false);
  }
  const reachRelay = others.filter((one) => one.relay !== undefined);
  expect(reachRelay.map(({ command }) => isAgent(command))).toEqual([true]);
  for (const text of [JSON.stringify(run.containers), run.log])
    for (const secret of [DUMMY_MODEL_KEY, DUMMY_SPEND_LIMIT])
      expect(text).not.toContain(secret);
});

test("a run at the spend limit ends as limit reached, although the adapter says done", async () => {
  const { api, factory, run, comment } = await runWithRelay({
    usage: { promptTokenCount: 1e15 },
  });

  expect(api.requests).toHaveLength(1);
  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **limit reached**");
  expect(comment).toContain("spend limit");
  expect(factory.git("rev-list", "--count", "main..factory/30")).toBe("1");
  expect(run.readAttachment("transcript.txt")).toContain(
    "The relay answered 403",
  );
  expectRelayOnlyForAgent(run);
});

test("a run whose costs are not known ends as error, although the adapter says done", async () => {
  const { factory, comment } = await runWithRelay();

  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **error**");
  expect(comment).toContain("costs");
});

test("no agent starts if the relay does not start", async () => {
  const { run, comment } = await runWithRelay({
    settings: { FAKE_RELAY_PROBLEM: "does not start" },
  });

  expect(comment).toContain("Outcome: **error**");
  expect(comment).toContain("relay did not start");
  expect(run.containers.some(({ command }) => isAgent(command))).toBe(false);
});

test("an agent whose relay ends by itself is stopped at once, and the run is an error", async () => {
  const { factory, run, comment } = await runWithRelay({
    script: HANGS,
    settings: { FAKE_RELAY_PROBLEM: "ends by itself" },
  });

  expect(comment).toContain("Outcome: **error**");
  expect(comment).toContain("relay broke");
  expect(factory.git("show", "factory/30:notes.txt")).toBe("Notes");
  // It is not started again.
  expect(run.containers.filter(({ command }) => isRelay(command))).toHaveLength(
    1,
  );
});

test("a relay that ended just before the agent did is noticed, too", async () => {
  const { factory, comment } = await runWithRelay({
    script: { steps: [{ run: "sleep 3" }] },
    settings: { FAKE_RELAY_PROBLEM: "ends unnoticed" },
  });

  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("relay broke");
});

test("the relay is removed after an agent that is stopped at its time limit", async () => {
  const { run, comment } = await runWithRelay({
    script: HANGS,
    settings: { FACTORY_AGENT_TIME_LIMIT_MINUTES: "0.05" },
  });

  expect(comment).toContain("Outcome: **limit reached**");
  expect(comment).toContain("time limit");
  expectRelayOnlyForAgent(run);
});

test("the relay is removed after an agent that crashes", async () => {
  const { run, comment } = await runWithRelay({ scenario: "crash" });

  expect(comment).toContain("Outcome: **error**");
  expectRelayOnlyForAgent(run);
});

test("Claude has its own access and gets no relay", async () => {
  const factory = await createFactory();
  factory.push({ "fake-claude.json": JSON.stringify({ ending: "success" }) });
  const { containers } = await factory.run({
    settings: { FACTORY_AGENT: "claude", FACTORY_MODEL: "claude-test-1" },
  });

  expect(factory.github.pullRequests).toHaveLength(1);
  expect(containers.some(({ command }) => isRelay(command))).toBe(false);
  const agent = containers.find(({ command }) => isAgent(command));
  expect(agent?.env).toEqual(expect.arrayContaining(SECRETS));
  expect(agent?.relay).toBeUndefined();
});
