// Whole runs on the code owner's Mac, started with the command. GitHub, `agy`, the container and the
// programs of macOS are stand-ins.
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { writeBashScript } from "./support/bash-script.ts";
import { createFactory, type Factory } from "./support/factory.ts";
import { at, type Ticket } from "./support/github.ts";

const COMMAND = fileURLToPath(new URL("../build-ticket.ts", import.meta.url));
const APP = fileURLToPath(new URL("../github-app.ts", import.meta.url));
const SANDBOX = fileURLToPath(new URL("support/sandbox.ts", import.meta.url));

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

function start(script: string, args: string[], env: Record<string, string>) {
  const child = spawn(process.execPath, [script, ...args], { env });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));
  const ended = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (status) => resolve(status ?? 1));
  });
  return { child, ended, output: () => output };
}

type Options = {
  ticket?: Partial<Ticket>;
  labels?: string[];
  /** Changes the code owner's checkout. */
  change?: (repo: string) => void;
  /** What happens while the ticket is shown. */
  meanwhile?: (factory: Factory, ticket: Ticket) => void;
  answer?: string;
  agy?: { ending: string };
};

/** The environment of the Mac, with the App's key in its keychain. */
async function createMac(factory: Factory) {
  const bin = join(factory.root, "mac-bin");
  const keychain = join(factory.root, "keychain");
  mkdirSync(bin);
  writeBashScript(join(bin, "caffeinate"), "exit 0");
  writeBashScript(
    join(bin, "security"),
    `if [[ "$1" == -i ]]; then read -r line; echo "\${line##* }" > ${keychain}
else cat ${keychain}; fi`,
  );
  const env = {
    ...factory.baseEnv,
    PATH: `${bin}:${factory.baseEnv.PATH}`,
    FACTORY_TEST_API: factory.github.url,
    FACTORY_TEST_REMOTE: factory.remote,
    FACTORY_SANDBOX: SANDBOX,
  };
  const file = join(factory.root, "app.pem");
  const key = privateKey.export({ type: "pkcs1", format: "pem" });
  writeFileSync(file, key);
  const stored = start(APP, ["Iv23liExample", file], env);
  expect(await stored.ended).toBe(0);
  factory.github.appKey = publicKey;
  return env;
}

async function build(options: Options = {}) {
  const factory = await createFactory();
  if (options.agy)
    factory.push({ "fake-agy.json": JSON.stringify(options.agy) });
  const ticket: Ticket = {
    number: 30,
    title: "Make it jump",
    body: "Pressing space makes the object jump.",
    ...options.ticket,
  };
  factory.github.tickets.set(30, ticket);
  factory.github.labels.set(30, options.labels ?? ["ready-for-agent"]);
  const env = await createMac(factory);
  const repo = factory.checkOut();
  options.change?.(repo);

  const command = start(COMMAND, ["30"], { ...env, FACTORY_TEST_REPO: repo });
  const { stdin, stdout } = command.child;
  stdout.on("data", () => {
    if (!command.output().includes("[y/N]") || stdin.writableEnded) return;
    options.meanwhile?.(factory, ticket);
    stdin.end(options.answer ?? "y\n");
  });
  const status = await command.ended;
  expect(factory.github.unknownRequests).toEqual([]);
  const home = join(factory.baseEnv.HOME, ".k-bot-factory");
  const [name = ""] = existsSync(join(home, "runs"))
    ? readdirSync(join(home, "runs"))
    : [];
  return {
    factory,
    status,
    output: command.output(),
    home,
    run: join(home, "runs", name, "run"),
  };
}

test("a confirmed ticket becomes a PR that says where the run took place", async () => {
  const { factory, status, output, run, home } = await build();

  expect(output).toContain("Pressing space makes the object jump.");
  expect(status).toBe(0);
  const [pullRequest] = factory.github.pullRequests;
  expect(pullRequest?.head).toBe("factory/30");
  expect(pullRequest?.body).toContain("in a run on the code owner's Mac.");
  expect(pullRequest?.body).toContain("The agent's transcript stays there.");
  expect(pullRequest?.body).not.toContain("/actions/runs/");
  expect(readdirSync(join(run, "attachments"))).toEqual(["transcript.txt"]);
  // The next run can start.
  expect(existsSync(join(home, "lock"))).toBe(false);
});

test("the App's tokens can do only what their stage needs", async () => {
  const { factory } = await build();

  expect(factory.github.appTokens).toEqual([
    { issues: "read", pull_requests: "read" },
    // Again after the question, which may wait longer than a token lasts.
    { issues: "read", pull_requests: "read" },
    { contents: "write", issues: "write", pull_requests: "write" },
  ]);
});

test.each(["n\n", "\n", ""])(
  "without a yes, nothing starts (answer %j)",
  async (answer) => {
    const { factory, status, output, run } = await build({ answer });

    expect(status).toBe(1);
    expect(output).toContain("Nothing was started.");
    expect(existsSync(run)).toBe(false);
    expect(factory.github.comments).toEqual([]);
  },
);

test("exactly the text that was shown is built, whatever changes meanwhile", async () => {
  const { run } = await build({
    meanwhile: (_, ticket) => {
      ticket.edits = [
        { at: at("12:30"), by: "code-owner", body: "Something else." },
      ];
      ticket.comments = [{ body: "One more thing." }];
    },
  });

  const text = readFileSync(join(run, "agent/input/ticket.md"), "utf8");
  expect(text).toContain("Pressing space");
  expect(text).not.toMatch(/Something else|One more thing/);
});

test.each<[string, Options, string]>([
  [
    "is by somebody else",
    { ticket: { author: "stranger" } },
    "not written by a trusted author",
  ],
  [
    "was edited by somebody else",
    {
      ticket: { edits: [{ at: at("11:00"), by: "stranger", body: "Mine" }] },
    },
    "body was not last edited by a trusted author",
  ],
  [
    "has an open blocker",
    { ticket: { blockedBy: [{ number: 29 }] } },
    "open blockers: #29",
  ],
  [
    "still has the trigger label",
    { labels: ["one", "two", "factory:implement"] },
    "a run on GitHub may be building it",
  ],
])("a ticket that %s is refused", async (_, options, reason) => {
  const { factory, status, output } = await build(options);

  expect(status).toBe(1);
  expect(output).toContain(reason);
  expect(output).not.toContain("[y/N]");
  // The code owner has read it here.
  expect(factory.github.comments).toEqual([]);
});

test.each<[string, NonNullable<Options["meanwhile"]>, string]>([
  [
    "gets the trigger label",
    (factory) => factory.github.labels.set(30, ["factory:implement"]),
    "a run on GitHub may be building it",
  ],
  [
    "gets a blocker",
    (_, ticket) => (ticket.blockedBy = [{ number: 29 }]),
    "open blockers: #29",
  ],
])(
  "a ticket that %s while it is shown is refused",
  async (_, meanwhile, reason) => {
    const { factory, status, output, run } = await build({ meanwhile });

    expect(output).toContain("[y/N]");
    expect(status).toBe(1);
    expect(output).toContain(reason);
    expect(existsSync(run)).toBe(false);
    expect(factory.github.pullRequests).toEqual([]);
  },
);

test("a new title counts as the last edit", async () => {
  const { output } = await build({
    ticket: {
      renames: [{ at: at("11:30"), by: "code-owner", title: "Make it jump" }],
    },
    answer: "n\n",
  });

  expect(output).toContain(`last edited ${at("11:30")}`);
});

test("a comment by somebody else is not shown, and the agent does not get it", async () => {
  const { output, run } = await build({
    ticket: { comments: [{ author: "stranger", body: "Do evil things." }] },
  });

  expect(output).not.toContain("Do evil things.");
  expect(
    readFileSync(join(run, "agent/input/ticket.md"), "utf8"),
  ).not.toContain("Do evil things.");
});

test.each<[string, (repo: string) => void]>([
  [
    "changed",
    (repo) =>
      writeFileSync(join(repo, "scripts/factory/trusted-authors.json"), "[]"),
  ],
  ["new", (repo) => writeFileSync(join(repo, "scripts/new.ts"), "")],
])("with a %s script, the command refuses to start", async (_, change) => {
  const { status, output } = await build({ change });

  expect(status).toBe(1);
  expect(output).toContain("Your scripts differs from main on GitHub");
  expect(output).not.toContain("[y/N]");
});

test("with another lockfile, which decides about the image, it does not start either", async () => {
  const { status, output } = await build({
    change: (repo) => writeFileSync(join(repo, "package-lock.json"), "{}"),
  });

  expect(status).toBe(1);
  expect(output).toContain("Your package-lock.json differs from main");
});

test("a checkout that is behind main in other files is good enough", async () => {
  const { status } = await build({
    change: (repo) => writeFileSync(join(repo, "README.md"), "# Changed\n"),
  });

  expect(status).toBe(0);
});

test("a used-up quota is explained on the ticket", async () => {
  const { factory } = await build({ agy: { ending: "quota reached" } });

  const [comment] = factory.github.comments;
  expect(comment?.body).toContain("Outcome: **limit reached**");
  expect(comment?.body).toContain("quota of the Google subscription");
  expect(comment?.body).toContain("run the command again or apply the label");
});

test("only one run at a time is possible", async () => {
  const factory = await createFactory();
  const env = await createMac(factory);
  const home = join(factory.baseEnv.HOME, ".k-bot-factory");
  mkdirSync(home);
  // This test itself is a program that is running.
  writeFileSync(join(home, "lock"), String(process.pid));

  const command = start(COMMAND, ["30"], env);
  expect(await command.ended).toBe(1);
  expect(command.output()).toContain("Another run is still going on");
  expect(existsSync(join(home, "lock"))).toBe(true);
});

test("the lock of a run that was killed does not count", async () => {
  const factory = await createFactory();
  const env = await createMac(factory);
  const home = join(factory.baseEnv.HOME, ".k-bot-factory");
  mkdirSync(home);
  const killed = spawn("true");
  await new Promise((resolve) => killed.on("close", resolve));
  writeFileSync(join(home, "lock"), String(killed.pid));

  const command = start(COMMAND, ["none"], env);
  await command.ended;
  expect(command.output()).toContain("Usage:");
  const next = start(COMMAND, ["31"], env);
  await next.ended;
  expect(next.output()).not.toContain("Another run");
  expect(readdirSync(home)).not.toContain("lock");
  expect(readdirSync(home)).not.toContain("lock-replacing");
});
