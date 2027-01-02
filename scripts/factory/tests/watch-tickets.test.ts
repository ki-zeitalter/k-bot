// Tickets that the code owner's Mac builds by itself once they have the label.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test, vi } from "vitest";
import { createFactory, type Factory } from "./support/factory.ts";
import {
  APP,
  at,
  FINDING_LABEL,
  LABELLED_AT,
  MAC_LABEL,
  TRIGGER_LABEL,
  TRUSTED_AUTHOR,
  type Ticket,
} from "./support/github.ts";
import { createMac, start } from "./support/mac.ts";

vi.setConfig({ testTimeout: 60_000 });

const WATCH = fileURLToPath(new URL("../watch-tickets.ts", import.meta.url));

function addTicket(factory: Factory, number: number, more: Partial<Ticket>) {
  factory.github.tickets.set(number, {
    number,
    title: "Make it jump",
    body: "Pressing space makes the object jump.",
    triggers: [{ at: LABELLED_AT, by: TRUSTED_AUTHOR, label: MAC_LABEL }],
    ...more,
  });
  factory.github.labels.set(number, ["ready-for-agent", MAC_LABEL]);
}

/** Starts the program as macOS does, from its own clone of `main`. */
async function startWatching(
  factory: Factory,
  variables: Record<string, string> = {},
) {
  const home = join(factory.baseEnv.HOME, ".k-bot-factory");
  const clone = join(home, "main");
  execFileSync("git", ["clone", "--quiet", factory.remote, clone]);
  const env = await createMac(factory);
  const program = start(WATCH, ["run"], {
    ...env,
    FACTORY_TEST_REPO: clone,
    FACTORY_TEST_POLL_MS: "100",
    // Any free one, because tests run at the same time.
    FACTORY_TEST_DASHBOARD_PORT: "0",
    ...variables,
  });
  onTestFinished(program.stop);
  const notifications = () => {
    const file = join(factory.root, "notifications");
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  };
  return { ...program, home, notifications };
}

const hasLabel = (factory: Factory, ticket: number) =>
  factory.github.labels.get(ticket)?.includes(MAC_LABEL);

/** Lets the program work until ticket 30 has lost its label. */
async function buildLabelled(
  more: Partial<Ticket> = {},
  prepare: (factory: Factory) => void = () => {},
) {
  const factory = await createFactory();
  addTicket(factory, 30, more);
  prepare(factory);
  const program = await startWatching(factory);
  await vi.waitUntil(() => program.output().includes("#30 is done"), {
    timeout: 50_000,
  });
  expect(factory.github.unknownRequests).toEqual([]);
  expect(hasLabel(factory, 30)).toBe(false);
  return { factory, comment: factory.github.comments[0]?.body ?? "" };
}

test("labelled tickets become PRs one after the other, without a question", async () => {
  const { factory } = await buildLabelled({}, (github) =>
    addTicket(github, 31, {}),
  );
  await vi.waitUntil(() => !hasLabel(factory, 31), { timeout: 50_000 });

  expect(factory.github.pullRequests.map(({ head }) => head)).toEqual([
    "factory/30",
    "factory/31",
  ]);
  expect(factory.github.pullRequests[0]?.body).toContain(
    "in a run on the code owner's Mac.",
  );
  expect(factory.github.labels.get(30)).toEqual(["ready-for-agent"]);
  expect(factory.github.comments).toEqual([]);
});

test.each<[string, Partial<Ticket>, string]>([
  [
    "was edited after the label, even by the code owner",
    { edits: [{ at: at("12:30"), by: TRUSTED_AUTHOR, body: "Other." }] },
    "it changed after the label was applied",
  ],
  [
    "was renamed after the label",
    { renames: [{ at: at("12:30"), by: TRUSTED_AUTHOR, title: "Other" }] },
    "it changed after the label was applied",
  ],
  [
    "was labelled by somebody else",
    { triggers: [{ at: LABELLED_AT, by: "stranger", label: MAC_LABEL }] },
    "cannot be determined when a trusted author applied the label",
  ],
  [
    "was labelled again by somebody else",
    {
      triggers: [
        { at: at("11:00"), by: TRUSTED_AUTHOR, label: MAC_LABEL },
        { at: LABELLED_AT, by: "stranger", label: MAC_LABEL },
      ],
    },
    "cannot be determined when a trusted author applied the label",
  ],
  ["has a blocker", { blockedBy: [{ number: 29 }] }, "open blockers: #29"],
])("a ticket that %s is refused on the ticket", async (_, more, reason) => {
  const { factory, comment } = await buildLabelled(more);

  expect(comment).toContain("The factory refused this ticket");
  expect(comment).toContain(reason);
  expect(factory.github.pullRequests).toEqual([]);
});

test.each<[string, Partial<Ticket>, string | undefined]>([
  [
    "edited by the code owner before the label is built",
    { edits: [{ at: at("11:00"), by: TRUSTED_AUTHOR, body: "Better." }] },
    undefined,
  ],
  [
    "edited after the label is refused",
    { edits: [{ at: at("12:30"), by: TRUSTED_AUTHOR, body: "Other." }] },
    "it changed after the label was applied",
  ],
  [
    "edited by a stranger is refused",
    {
      edits: [
        { at: at("11:00"), by: "stranger", body: "Changed." },
        { at: at("11:01"), by: TRUSTED_AUTHOR, body: "Better." },
      ],
    },
    "neither the factory nor a trusted author",
  ],
  [
    "labelled by somebody else is refused",
    { triggers: [{ at: LABELLED_AT, by: "stranger", label: MAC_LABEL }] },
    "cannot be determined when a trusted author applied the label",
  ],
])("an Architecture Finding %s", async (_, more, reason) => {
  const { factory, comment } = await buildLabelled(
    { author: APP, ...more },
    ({ github }) => github.labels.set(30, [FINDING_LABEL, MAC_LABEL]),
  );

  expect(comment).toContain(reason ?? "");
  expect(factory.github.pullRequests).toHaveLength(reason ? 0 : 1);
});

test("a ticket is not built in both places at once", async () => {
  const { factory, comment } = await buildLabelled({}, ({ github }) =>
    github.labels.set(30, [TRIGGER_LABEL, MAC_LABEL]),
  );

  expect(comment).toContain("a run on GitHub may be building it");
  // It belongs to the run there.
  expect(factory.github.labels.get(30)).toEqual([TRIGGER_LABEL]);
});

test("a ticket for an interactive session is refused on both routes", async () => {
  const { factory, comment } = await buildLabelled({}, ({ github }) =>
    github.labels.set(30, ["interactive-only", MAC_LABEL]),
  );
  expect(comment).toContain("`interactive-only`");
  expect(factory.github.pullRequests).toEqual([]);
  expect(factory.github.labels.get(30)).toEqual(["interactive-only"]);

  const onGitHub = await createFactory();
  const { agentDir } = await onGitHub.run({
    otherLabels: ["interactive-only"],
  });
  expect(existsSync(agentDir)).toBe(false);
  expect(onGitHub.github.comments[0]?.body).toContain("`interactive-only`");
  expect(onGitHub.github.pullRequests).toEqual([]);
});

test("a run on GitHub refuses a ticket that the Mac may be building", async () => {
  const factory = await createFactory();
  await factory.run({ otherLabels: [MAC_LABEL] });

  expect(factory.github.comments[0]?.body).toContain(
    "a run on the code owner's Mac may be building it",
  );
  expect(factory.github.labels.get(30)).toEqual(["ready-for-agent", MAC_LABEL]);
});

test("a run that broke off is reported, and not started again", async () => {
  const { factory, comment } = await buildLabelled({}, ({ baseEnv }) => {
    const folder = join(baseEnv.HOME, ".k-bot-factory", "started");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "30"), LABELLED_AT);
  });

  expect(comment).toContain("broke off");
  expect(factory.github.pullRequests).toEqual([]);
});

test("a new label starts a ticket again that was built before", async () => {
  const { factory } = await buildLabelled({}, ({ baseEnv }) => {
    const folder = join(baseEnv.HOME, ".k-bot-factory", "started");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "30"), at("11:00"));
  });

  expect(factory.github.pullRequests).toHaveLength(1);
});

test("a ticket that cannot be started keeps its label, and the Mac says so once", async () => {
  const factory = await createFactory();
  addTicket(factory, 30, {});
  const home = join(factory.baseEnv.HOME, ".k-bot-factory");
  mkdirSync(home, { recursive: true });
  // As after a run in which the login was found.
  writeFileSync(join(home, "login-may-have-leaked"), "");
  const { output, notifications } = await startWatching(factory);
  await vi.waitUntil(() => output().split("Building ticket #30").length > 2, {
    timeout: 50_000,
  });

  expect(hasLabel(factory, 30)).toBe(true);
  expect(notifications().trim().split("\n")).toHaveLength(1);
  expect(notifications()).toContain("Ticket #30 could not be built");
  expect(factory.github.comments).toEqual([]);
});

test("a built ticket that GitHub still lists is not started again, and does not hold up others", async () => {
  const factory = await createFactory();
  addTicket(factory, 30, {});
  factory.github.listedWithoutLabel.add(30);
  const { output, notifications } = await startWatching(factory);
  await vi.waitUntil(() => output().includes("#30 is done"), {
    timeout: 50_000,
  });
  addTicket(factory, 31, {});
  // Not the log, which has the line before the notification is shown.
  await vi.waitUntil(() => notifications().includes("#31 is done"), {
    timeout: 50_000,
  });

  expect(output().split("Building ticket #30")).toHaveLength(2);
  expect(notifications().trim().split("\n")).toEqual([
    "Ticket #30 is done. Make it jump: PR ready.",
    "Ticket #31 is done. Make it jump: PR ready.",
  ]);
  expect(factory.github.pullRequests).toHaveLength(2);
});

test("it ends when main has changed, so that macOS starts the new version", async () => {
  const factory = await createFactory();
  const { ended, output, home } = await startWatching(factory);
  await vi.waitUntil(() => output().includes("Waiting for tickets"));
  factory.push({ "new.txt": "new\n" });
  addTicket(factory, 30, {});

  expect(await ended).toBe(0);
  expect(existsSync(join(home, "main", "new.txt"))).toBe(true);
  expect(hasLabel(factory, 30)).toBe(true);
});

test("a new version is also started while no ticket waits", async () => {
  const factory = await createFactory();
  const { ended, output } = await startWatching(factory);
  await vi.waitUntil(() => output().includes("Waiting for tickets"));
  factory.push({ "new.txt": "new\n" });

  expect(await ended).toBe(0);
  expect(output()).toContain("There is a new version of main.");
});

test("a ticket is built without the dashboard, too, and the Mac says once that it is missing", async () => {
  const factory = await createFactory();
  const other = createServer();
  await new Promise<void>((resolve) => {
    other.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => void other.close());
  const address = other.address();
  const port = typeof address === "object" ? address?.port : undefined;
  const { output, notifications } = await startWatching(factory, {
    FACTORY_TEST_DASHBOARD_PORT: String(port),
  });
  await vi.waitUntil(
    () => output().split("The dashboard did not start").length > 5,
    { timeout: 50_000 },
  );
  addTicket(factory, 30, {});
  await vi.waitUntil(() => output().includes("#30 is done"), {
    timeout: 50_000,
  });

  expect(notifications().split("The dashboard does not start")).toHaveLength(2);
  expect(factory.github.pullRequests).toHaveLength(1);
});

test("it does not work in a folder that is not its own", async () => {
  const factory = await createFactory();
  const env = await createMac(factory);
  const repo = factory.checkOut();
  const { ended, output } = start(WATCH, ["run"], {
    ...env,
    FACTORY_TEST_REPO: repo,
  });

  expect(await ended).toBe(1);
  expect(output()).toContain("watch-tickets.ts install");
});

test("it is installed as a service of macOS that runs its own clone, and removed again", async () => {
  const factory = await createFactory();
  factory.push({ "scripts/factory/watch-tickets.ts": "" });
  const env = await createMac(factory);
  const { HOME } = factory.baseEnv;
  const plist = join(HOME, "Library/LaunchAgents/k-bot-factory.plist");

  const installed = start(WATCH, ["install"], env);
  expect(await installed.ended, installed.output()).toBe(0);
  const program = join(
    HOME,
    ".k-bot-factory/main/scripts/factory/watch-tickets.ts",
  );
  expect(existsSync(program)).toBe(true);
  expect(readFileSync(plist, "utf8")).toContain(
    `<string>${program}</string><string>run</string>`,
  );
  const calls = readFileSync(join(factory.root, "launchctl"), "utf8");
  expect(calls).toContain(`bootstrap gui/${process.getuid?.()} ${plist}`);

  expect(await start(WATCH, ["uninstall"], env).ended).toBe(0);
  expect(existsSync(plist)).toBe(false);
});
