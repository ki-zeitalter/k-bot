// What the service on the code owner's Mac sends to their phone.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, onTestFinished, test, vi } from "vitest";
import { createFactory, type Factory } from "./support/factory.ts";
import { MAC_IMPLEMENT_LABEL } from "./support/github.ts";
import { addTicket, finding, scan, type Options } from "./support/scanning.ts";
import { BOT_TOKEN, refusal, startTelegram } from "./support/telegram.ts";
import { startWatching } from "./support/watching.ts";

vi.setConfig({ testTimeout: 60_000 });

const waitFor = (condition: () => boolean) =>
  vi.waitUntil(condition, { timeout: 50_000 });

const label = (factory: Factory, ticket: number) =>
  addTicket(factory, ticket, MAC_IMPLEMENT_LABEL);

const tries = (output: () => string) =>
  output().split("Building ticket #30").length - 1;

const ticketUrl = (ticket: number) =>
  `https://github.com/ki-zeitalter/k-bot/issues/${ticket}`;

test("a run that opened a PR sends its address", async () => {
  const telegram = await startTelegram();
  const factory = await createFactory();
  label(factory, 30);
  await startWatching(factory, {}, telegram);
  await waitFor(() => telegram.messages.length > 0);

  expect(telegram.messages).toEqual([
    expect.stringMatching(
      /^✅ #30 Look at the architecture: PR ready\nhttps:\/\/github\.com\/ki-zeitalter\/k-bot\/pull\/\d+$/,
    ),
  ]);
});

test.each<[string, (factory: Factory) => void, string]>([
  [
    "was refused",
    ({ github }) => {
      const ticket = github.tickets.get(30);
      if (ticket) ticket.author = "stranger";
    },
    "❌ #30 Look at the architecture: Refused",
  ],
  [
    "ended without a PR",
    (factory) =>
      factory.push({ "fake-agy.json": JSON.stringify({ ending: "gave up" }) }),
    "❌ #30 Look at the architecture: Agent gave up",
  ],
  [
    "could not be published",
    ({ github }) => (github.refusesPullRequests = true),
    "⚠️ #30 Look at the architecture: could not be built.",
  ],
])(
  "a run that %s sends the address of its ticket",
  async (_, prepare, text) => {
    const telegram = await startTelegram();
    const factory = await createFactory();
    label(factory, 30);
    prepare(factory);
    await startWatching(factory, {}, telegram);
    await waitFor(() => telegram.messages.length > 0);

    expect(telegram.messages).toEqual([`${text}\n${ticketUrl(30)}`]);
  },
);

test.each<[string, Options, string]>([
  [
    "with findings",
    { scan: { findings: [finding("One"), finding("Two")] } },
    "🔎 #30 Look at the architecture: 2 Architecture Findings filed",
  ],
  [
    "without a result",
    { ending: "status ERROR" },
    "⚠️ #30 Look at the architecture: The Architecture Scan failed: Error",
  ],
])("an Architecture Scan that ended %s sends it", async (_, options, text) => {
  const telegram = await startTelegram();
  await scan({ ...options, telegram });
  await waitFor(() => telegram.messages.length > 0);

  expect(telegram.messages).toEqual([`${text}\n${ticketUrl(30)}`]);
});

test("a run that cannot start is reported once, also after a restart, and again after it was built", async () => {
  const telegram = await startTelegram();
  const factory = await createFactory();
  label(factory, 30);
  const home = join(factory.baseEnv.HOME, ".k-bot-factory");
  const marker = join(home, "login-may-have-leaked");
  mkdirSync(home, { recursive: true });
  writeFileSync(marker, "");
  const first = await startWatching(factory, {}, telegram);
  const failed = [
    `⚠️ #30 Look at the architecture: could not be built. The factory tries again every half hour.\n${ticketUrl(30)}`,
  ];
  await waitFor(() => tries(first.output) > 1);
  expect(telegram.messages).toEqual(failed);

  await first.stop();
  const second = first.run();
  await waitFor(() => tries(second.output) > 1);
  expect(telegram.messages).toEqual(failed);
  expect(first.notifications().trim().split("\n")).toHaveLength(1);

  rmSync(marker);
  await waitFor(() => telegram.messages.length > 1);
  expect(telegram.messages[1]).toContain("✅ #30");

  writeFileSync(marker, "");
  label(factory, 31);
  await waitFor(() => telegram.messages.length > 2);
  expect(telegram.messages[2]).toContain("⚠️ #31");
});

test("a problem of the service is reported when it lasts, with an all-clear, and again when it comes back", async () => {
  const telegram = await startTelegram();
  const factory = await createFactory();
  const program = await startWatching(factory, {}, telegram);
  await waitFor(() => program.output().includes("Waiting for tickets"));
  const { github } = factory;

  // Much shorter than 30 polls.
  github.isDown = true;
  await waitFor(() => program.notifications() !== "");
  github.isDown = false;
  await sleep(1000);
  expect(telegram.messages).toEqual([]);

  github.isDown = true;
  await waitFor(() => telegram.messages.length > 0);
  await sleep(500);
  expect(telegram.messages).toHaveLength(1);
  expect(telegram.messages[0]).toMatch(/^⚠️ The factory has a problem: /);
  expect(telegram.messages[0]).not.toContain("http");

  github.isDown = false;
  await waitFor(() => telegram.messages.length > 1);
  expect(telegram.messages[1]).toMatch(
    /^👍 The factory works again after about \d+ minutes?\. The problem was: /,
  );
  // Each time it came, and not while it lasted.
  expect(program.notifications().trim().split("\n")).toHaveLength(2);

  github.isDown = true;
  await waitFor(() => telegram.messages.length > 2);
  expect(telegram.messages[2]).toBe(telegram.messages[0]);
});

test("a problem goes on and ends across a restart", async () => {
  const telegram = await startTelegram();
  const factory = await createFactory();
  const first = await startWatching(factory, {}, telegram);
  await waitFor(() => first.output().includes("Waiting for tickets"));
  factory.github.isDown = true;
  await waitFor(() => telegram.messages.length > 0);
  await first.stop();
  const second = first.run();
  await waitFor(() => second.output().includes("Waiting for tickets"));
  await sleep(1000);
  expect(telegram.messages).toHaveLength(1);

  factory.github.isDown = false;
  await waitFor(() => telegram.messages.length > 1);
  expect(telegram.messages[1]).toContain("works again");
});

test("a missing dashboard is no message for the phone", async () => {
  const telegram = await startTelegram();
  const factory = await createFactory();
  const other = createServer();
  await new Promise<void>((resolve) => {
    other.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => void other.close());
  const address = other.address();
  const port = typeof address === "object" ? address?.port : undefined;
  const { notifications } = await startWatching(
    factory,
    { FACTORY_TEST_DASHBOARD_PORT: String(port) },
    telegram,
  );
  await waitFor(() => notifications().includes("The dashboard does not start"));
  label(factory, 30);
  await waitFor(() => telegram.messages.length > 0);

  expect(telegram.messages).toEqual([expect.stringContaining("✅ #30")]);
});

test.each([
  ["refuses", () => refusal(500, "Internal Server Error")],
  ["does not answer", () => "none" as const],
])(
  "if Telegram %s, runs go on and the message is dropped after some tries",
  async (_, failure) => {
    const telegram = await startTelegram();
    const factory = await createFactory();
    label(factory, 30);
    const { output, home } = await startWatching(factory, {}, telegram);
    telegram.failure = failure();
    await waitFor(() => output().includes("was not sent"));
    label(factory, 31);
    await waitFor(() => output().includes("#31 is done"));

    expect(factory.github.pullRequests).toHaveLength(2);
    expect(telegram.messages).toEqual([]);
    expect(output()).toContain("✅ #30");
    expect(output()).not.toContain(BOT_TOKEN);
    expect(
      spawnSync("grep", ["-rl", BOT_TOKEN, home], { encoding: "utf8" }).stdout,
    ).toBe("");

    // The next message arrives again.
    telegram.failure = undefined;
    await waitFor(() => telegram.messages.length > 0);
    expect(telegram.messages[0]).toContain("✅ #31");
  },
);

test("the factory waits as long as Telegram asks for", async () => {
  const telegram = await startTelegram();
  const factory = await createFactory();
  label(factory, 30);
  await startWatching(factory, {}, telegram);
  telegram.failure = refusal(429, "Too Many Requests: retry after 2", {
    retry_after: 2,
  });
  await waitFor(() => telegram.tries.length > 0);
  telegram.failure = undefined;
  await waitFor(() => telegram.messages.length > 0);

  const [first = 0, second = 0] = telegram.tries;
  expect(second - first).toBeGreaterThanOrEqual(1900);
});

test("a message that waits for another try arrives once after a new version has started", async () => {
  const telegram = await startTelegram();
  const factory = await createFactory();
  label(factory, 30);
  const first = await startWatching(factory, {}, telegram);
  telegram.failure = refusal(429, "Too Many Requests: retry after 600", {
    retry_after: 600,
  });
  await waitFor(() => telegram.tries.length > 0);
  factory.push({ "new.txt": "new\n" });
  expect(await first.ended).toBe(0);
  expect(telegram.messages).toEqual([]);

  telegram.failure = undefined;
  const second = first.run();
  await waitFor(() => second.output().includes("Waiting for tickets"));
  await waitFor(() => telegram.messages.length > 0);
  await sleep(500);
  expect(telegram.messages).toEqual([expect.stringContaining("✅ #30")]);
});

test("a problem with only some answers of GitHub lasts, too", async () => {
  const telegram = await startTelegram();
  const factory = await createFactory();
  label(factory, 30);
  factory.github.faultyAnswers.set("Labels", { page: null });
  const { notifications } = await startWatching(factory, {}, telegram);
  await waitFor(() => telegram.messages.length > 0);

  expect(telegram.messages[0]).toContain("The factory has a problem");
  expect(notifications().trim().split("\n")).toHaveLength(1);
});

test("a text that is too long for Telegram is shortened, but not its link", async () => {
  const telegram = await startTelegram();
  const factory = await createFactory();
  addTicket(factory, 30, MAC_IMPLEMENT_LABEL, {
    title: "x".repeat(5000),
    author: "stranger",
  });
  await startWatching(factory, {}, telegram);
  await waitFor(() => telegram.messages.length > 0);

  expect(telegram.messages[0]).toMatch(/^❌ #30 x+\n/);
  expect(telegram.messages[0]?.endsWith(`\n${ticketUrl(30)}`)).toBe(true);
});
