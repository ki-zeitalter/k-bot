// Whole runs that may generate assets, or must not. The asset relay and the script for assets are the
// real ones; fal.ai, GitHub, `agy`, the containers and the keychain are stand-ins.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { KEY } from "../../tests/fal-stand-in.ts";
import { startFalForTest } from "./support/asset-relay.ts";
import { createFactory, type ContainerEvent } from "./support/factory.ts";
import { LABELLED_AT, MAC_LABEL, TRUSTED_AUTHOR } from "./support/github.ts";
import { createMac, start } from "./support/mac.ts";
import { isAgent, isAssetRelay } from "./support/relay-command.ts";

const program = (name: string) =>
  fileURLToPath(new URL(`../${name}`, import.meta.url));
const GENERATE = program("../assets/generate.ts");

const GENERATORS = program("../assets/generators.json");

const LIMIT = "43.21";
const LINE = "Assets: supply-crate";
const generateCrate = (prompt: string) =>
  `node ${GENERATE} supply-crate --model=fal-ai/nano-banana-2 --prompt="${prompt}"`;
/** What the agent does to make the asset. */
const MAKE_CRATE = [
  generateCrate("A crate"),
  "git add assets && git commit --quiet --message 'Add the crate'",
];

type Mac = Awaited<ReturnType<typeof createMac>>;

/** Stores the key and the limit with the command, as the code owner types them. */
async function storeKey(env: Mac, limit = LIMIT, key = KEY) {
  const command = start(program("fal-key.ts"), ["store"], env);
  command.child.stdin.end(`${limit}\n${key}\n`);
  return { status: await command.ended, output: command.output() };
}

type Options = {
  body?: string;
  commands?: string[];
  /** How the agent ends, by default with success. */
  ending?: string;
  /** What the agent writes in its result: why it gives up, or in the description of the PR. */
  text?: string;
  limit?: string;
  hasKey?: boolean;
  variables?: Record<string, string>;
};

/** Builds a labelled ticket on the Mac. */
async function build({
  body = LINE,
  commands = [],
  ending,
  text,
  limit = LIMIT,
  hasKey = true,
  variables = {},
}: Options = {}) {
  const fal = await startFalForTest();
  const factory = await createFactory();
  factory.push({
    "fake-agy.json": JSON.stringify({ commands, ending, text }),
    ".gitignore": "node_modules\nassets-raw\n",
    "scripts/assets/generators.json": readFileSync(GENERATORS, "utf8"),
  });
  factory.github.tickets.set(30, {
    number: 30,
    title: "Make a crate",
    body: `The station needs a crate.\n\n${body}`,
    triggers: [{ at: LABELLED_AT, by: TRUSTED_AUTHOR, label: MAC_LABEL }],
  });
  factory.github.labels.set(30, [MAC_LABEL]);
  const env = await createMac(factory);
  if (hasKey) expect(await storeKey(env, limit)).toMatchObject({ status: 0 });

  const containerLog = join(factory.root, "containers.log");
  writeFileSync(containerLog, "");
  const command = start(program("build-ticket.ts"), ["30", "--by-label"], {
    ...env,
    FACTORY_TEST_REPO: factory.checkOut(),
    FAKE_SANDBOX_LOG: containerLog,
    FAKE_FAL: fal.origin,
    ...variables,
  });
  const status = await command.ended;
  const events = readFileSync(containerLog, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line): ContainerEvent => JSON.parse(line));
  const home = join(factory.baseEnv.HOME, ".k-bot-factory");
  const [name = ""] = readdirSync(join(home, "runs"));
  const run = join(home, "runs", name, "run");
  return {
    fal,
    factory,
    status,
    output: command.output(),
    events,
    containers: events.filter(({ event }) => event === "started"),
    home,
    run,
    prompt: () => readFileSync(join(run, "agent/input/prompt.md"), "utf8"),
    pullRequest: factory.github.pullRequests[0]?.body ?? "",
    comment: factory.github.comments[0]?.body ?? "",
  };
}

type FinishedRun = Awaited<ReturnType<typeof build>>;

test("a ticket with the line becomes a PR with an asset that says how to judge it", async () => {
  const { fal, factory, output, pullRequest } = await build({
    commands: MAKE_CRATE,
  });

  expect(factory.github.pullRequests, output).toHaveLength(1);
  expect(fal.sent).toHaveLength(1);
  expect(
    factory.git("show", "factory/30:assets/supply-crate/asset.json"),
  ).toContain("A crate");
  expect(pullRequest).toContain("## Assets to judge");
  expect(pullRequest).toContain("`npm run assets:view`");
  expect(pullRequest).toContain("- `supply-crate`");
});

test("only the asset relay gets the key and reaches fal.ai, and only the agent reaches the relay", async () => {
  const { containers, events, output, run } = await build({
    commands: MAKE_CRATE,
  });

  const relays = containers.filter(({ command }) => isAssetRelay(command));
  expect(relays).toHaveLength(1);
  expect(relays[0]).toMatchObject({
    env: ["FACTORY_FAL_KEY", "FACTORY_ASSET_LIMIT_USD"],
    hosts: ["queue.fal.run", "api.fal.ai", "v3.fal.media", "v3b.fal.media"],
    loginHosts: [],
  });
  // The report is out of the agent's reach.
  expect(relays[0]?.mount).toBe(join(run, "asset-relay"));

  const others = containers.filter(({ command }) => !isAssetRelay(command));
  for (const { env, hosts, inboundPort } of others) {
    expect(env).toEqual([]);
    expect(hosts).toEqual(["registry.npmjs.org"]);
    expect(inboundPort).toBeUndefined();
  }
  const reachRelay = others.filter(({ relay }) => relay !== undefined);
  expect(reachRelay.map(({ command }) => isAgent(command))).toEqual([true]);

  const order = events
    .filter(({ command }) => isAssetRelay(command) || isAgent(command))
    .map(
      ({ command, event }) =>
        `${isAgent(command) ? "agent" : "relay"} ${event}`,
    );
  expect(order).toEqual([
    "relay started",
    "agent started",
    "agent ended",
    "relay ended",
  ]);

  const transcript = readFileSync(join(run, "transcript.txt"), "utf8");
  expect(transcript).toContain("Saved assets-raw/supply-crate");
  for (const text of [output, JSON.stringify(containers), transcript])
    for (const secret of [KEY, LIMIT]) expect(text).not.toContain(secret);
});

/** Enough for one image at the maximum price of the model list, but not for two. */
const LIMIT_FOR_ONE = "0.13";
/** Asks for a second asset, and goes on if that is refused. */
const TRY_DOOR = `node ${GENERATE} door --model=fal-ai/nano-banana-2 --prompt="A door" || true`;

/** Neither the limit nor any price is in what a run shows. */
function expectNoAmounts(
  { comment, output, pullRequest, run }: FinishedRun,
  limit: string,
) {
  const transcript = readFileSync(join(run, "transcript.txt"), "utf8");
  const amount = new RegExp(
    String.raw`(?<![\d.])${limit.replace(".", String.raw`\.`)}(?!\d)|\$\d+\.\d`,
  );
  for (const text of [comment, output, pullRequest, transcript])
    expect(text).not.toMatch(amount);
}

test("after three failed attempts at an asset, the rest is kept and the ticket gets the attempts", async () => {
  const built = await build({
    commands: [
      generateCrate("A crate"),
      generateCrate("A crate, plain"),
      generateCrate("A crate, no text"),
      "rm -r assets",
    ],
    ending: "gave up",
    text: `The crate failed three times:\n\n1. It had a logo.\n2. It had two lids.\n3. It had text, at ${LIMIT}.`,
  });
  const { fal, factory, comment } = built;

  expect(fal.sent).toHaveLength(3);
  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **gave up**");
  for (const fault of ["1. It had a logo.", "2. It had two lids.", "3. It had"])
    expect(comment).toContain(fault);
  expect(factory.git("show", "factory/30:gemini.txt")).toContain("Started");
  expectNoAmounts(built, LIMIT);
});

test("at the asset limit, the agent goes on, and the run ends as limit reached with its report", async () => {
  const built = await build({
    limit: LIMIT_FOR_ONE,
    commands: [...MAKE_CRATE, TRY_DOOR],
    ending: "gave up",
    text: `The door is missing, at ${LIMIT_FOR_ONE}.`,
  });
  const { fal, factory, comment } = built;

  expect(fal.sent).toHaveLength(1);
  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **limit reached**");
  expect(comment).toContain("The asset limit was reached");
  expect(comment).not.toMatch(/spend limit|quota/);
  expect(comment).toContain("The door is missing");
  expect(comment).toContain("### Missing\n\n- The rest");
  // Both what was made before the refusal and what was built after it.
  for (const file of ["assets/supply-crate/asset.json", "gemini.txt"])
    expect(factory.git("show", `factory/30:${file}`)).not.toBe("");
  expectNoAmounts(built, LIMIT_FOR_ONE);
});

test("an agent that says it is done although the asset limit stopped a request gets no PR", async () => {
  const { factory, comment } = await build({
    limit: LIMIT_FOR_ONE,
    commands: [...MAKE_CRATE, TRY_DOOR],
  });

  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **limit reached**");
  expect(comment).toContain("The asset limit was reached");
  expect(comment).toContain("The agent said that the work is done");
  expect(factory.branches()).toContain("factory/30");
});

test("an agent that finishes with the last request that the asset limit allows is done", async () => {
  const built = await build({
    limit: LIMIT_FOR_ONE,
    commands: MAKE_CRATE,
    text: `an agent with a limit of ${LIMIT_FOR_ONE}`,
  });
  const { fal, factory, output, pullRequest } = built;

  expect(fal.sent).toHaveLength(1);
  expect(factory.github.pullRequests, output).toHaveLength(1);
  expect(factory.github.comments).toEqual([]);
  expect(pullRequest).toContain("a limit of [amount removed]");
  expectNoAmounts(built, LIMIT_FOR_ONE);
});

test.each([
  ["quota reached at the end", "limit reached", "quota"],
  ["status ERROR", "error", "reported an error"],
])(
  "with the ending %s after the asset limit, the comment names both",
  async (ending, outcome, reason) => {
    const { comment } = await build({
      limit: LIMIT_FOR_ONE,
      commands: [...MAKE_CRATE, TRY_DOOR],
      ending,
    });

    expect(comment).toContain(`Outcome: **${outcome}**`);
    expect(comment).toContain(reason);
    expect(comment).toContain("the asset limit was reached");
  },
);

test("the agent is told the rules for assets", async () => {
  const { prompt } = await build();

  expect(prompt()).toContain("This run **can** generate assets");
  expect(prompt()).toContain(".agents/skills/make-asset/SKILL.md");
  expect(prompt()).toContain("as soon as it passes its checks");
  expect(prompt()).toContain("list each attempt with its fault in `reason`");
  expect(prompt()).toContain("stop generating, but not working");
});

test.each([
  ["has no line", "Make it nice."],
  ["names the line only in a sentence", "Add `Assets: supply-crate` later."],
  ["has it only in a hidden comment", "<!--\nAssets: supply-crate\n-->"],
])(
  "a ticket that %s starts no asset relay and needs no key",
  async (_, body) => {
    const { factory, containers, prompt, pullRequest } = await build({
      body,
      hasKey: false,
    });

    expect(factory.github.pullRequests).toHaveLength(1);
    expect(containers.some(({ command }) => isAssetRelay(command))).toBe(false);
    expect(containers.every(({ relay }) => relay === undefined)).toBe(true);
    expect(prompt()).toContain("This run **cannot** generate assets");
    expect(prompt()).toContain("this run cannot generate any");
    expect(pullRequest).not.toContain("Assets to judge");
  },
);

test.each<[string, Options, string]>([
  ["without key and limit", { hasKey: false }, "fal-key.ts store"],
  ["with other names", { body: "Assets: Supply Crate" }, "in lower case"],
  ["with a list item", { body: "- Assets: supply-crate" }, "in lower case"],
  ["with code", { body: "`Assets: supply-crate`" }, "in lower case"],
  ["with no names", { body: "**Assets:**" }, "in lower case"],
])(
  "%s, the ticket is refused and does not hold up others",
  async (_, options, reason) => {
    const { factory, status, comment, containers } = await build(options);

    expect(status).toBe(0);
    expect(comment).toContain("The factory refused this ticket");
    expect(comment).toContain(reason);
    expect(containers).toEqual([]);
    expect(factory.github.labels.get(30)).toEqual([]);
  },
);

test("a run with the fal.ai key in its commits is blocked, and the login does not count as leaked", async () => {
  const { factory, output, home, comment } = await build({
    commands: [
      `printf '%s' '${KEY.slice(0, 5)}' > key.txt; printf '%s' '${KEY.slice(5)}' >> key.txt`,
      "git add key.txt && git commit --quiet --message 'Add a file'",
    ],
  });

  expect(comment).toContain("The factory run was blocked.");
  expect(factory.github.pullRequests).toEqual([]);
  expect(factory.branches()).toEqual(["main"]);
  expect(output).toContain("The agent may have read the fal.ai key.");
  expect(output).not.toContain(KEY);
  expect(existsSync(join(home, "login-may-have-leaked"))).toBe(false);
});

test("no agent starts if the asset relay does not start", async () => {
  const { containers, comment } = await build({
    variables: { FAKE_ASSET_RELAY_PROBLEM: "does not start" },
  });

  expect(comment).toContain("Outcome: **error**");
  expect(comment).toContain("The asset relay did not start.");
  expect(containers.some(({ command }) => isAgent(command))).toBe(false);
});

test("an agent whose asset relay ends by itself is stopped at once", async () => {
  const { comment } = await build({
    commands: ["sleep 300"],
    variables: { FAKE_ASSET_RELAY_PROBLEM: "ends by itself" },
  });

  expect(comment).toContain("Outcome: **error**");
  expect(comment).toContain("The asset relay broke");
});

test.each([
  ["fake", "cannot look at images"],
  ["claude", "whether it can look at images"],
  ["gemini", "no asset relay on GitHub yet"],
])(
  "a run on GitHub with the agent %s refuses the line and says why",
  async (agent, reason) => {
    const factory = await createFactory();
    const { containers } = await factory.run({
      ticket: { body: `A crate.\n\n${LINE}` },
      settings: { FACTORY_AGENT: agent },
    });

    expect(factory.github.comments[0]?.body).toContain(
      "The factory refused this ticket",
    );
    expect(factory.github.comments[0]?.body).toContain(reason);
    expect(containers).toEqual([]);
  },
);

test.each([
  ["a limit that logs could show", "5", KEY],
  ["a key that is none", LIMIT, "not-a-key"],
  ["no key", LIMIT, ""],
])("the command for the key refuses %s", async (_, limit, key) => {
  const { status, output } = await storeKey(
    await createMac(await createFactory()),
    limit,
    key,
  );

  expect(status).toBe(1);
  expect(output).toContain("Nothing was stored.");
});

test("the key is never printed, and can be deleted", async () => {
  const env = await createMac(await createFactory());
  const { status, output } = await storeKey(env);
  expect(status).toBe(0);
  expect(output).not.toContain(KEY);

  const deletion = start(program("fal-key.ts"), ["delete"], env);
  expect(await deletion.ended).toBe(0);
  expect(readdirSync(join(env.HOME, "../keychain"))).toEqual([
    "k-bot-factory-app",
  ]);
});
