import { expect, test } from "vitest";
import {
  BROKEN_FILE,
  DUMMY_MODEL_KEY,
  DUMMY_SPEND_LIMIT,
} from "../agents/fake/fake-agent.ts";
import { HARMLESS_TEXT } from "../agents/fake/scenarios/mentions-and-keywords.ts";
import {
  MODEL_KEY,
  SCRIPT_FILE,
  type Script,
} from "../agents/fake/scenarios/scripted.ts";
import { createFactory, RUN_URL, type RunOptions } from "./support/factory.ts";

/** What GitHub acts on, from its documentation on linking PRs and on mentions. */
const CLOSING =
  /\b(close[sd]?|fix(e[sd])?|resolve[sd]?):?\s+(#\d|GH-\d|[\w.-]+\/[\w.-]+#\d|https:\/\/github\.com)/i;
/** What makes GitHub skip the checks: https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs */
const SKIPPING =
  /\[(skip ci|ci skip|no ci|skip actions|actions skip)\]|^skip-checks:/im;
const MENTION = /(^|[^a-z0-9])@[a-z0-9]/im;

/** Resolves character references as a browser does, and removes what it does not show. */
function rendered(markdown: string): string {
  return markdown
    .replaceAll(/<!--.*?-->|\\(?=#)/g, "")
    .replaceAll("&commat;", "@")
    .replaceAll("&num;", "#")
    .replaceAll("&nbsp", " ")
    .replaceAll(/&#(\d+);?/g, (_, code) => String.fromCodePoint(Number(code)))
    .replaceAll(/&#x([0-9a-f]+);?/gi, (_, code) =>
      String.fromCodePoint(Number.parseInt(String(code), 16)),
    );
}

function expectInactive(text: string): void {
  for (const form of [text, rendered(text)]) {
    expect(form).not.toMatch(CLOSING);
    expect(form).not.toMatch(MENTION);
    expect(form).not.toMatch(SKIPPING);
  }
}

/** Runs the fake agent and checks that nothing of it gets out. */
async function expectBlocked(options: RunOptions, files = {}): Promise<void> {
  const factory = await createFactory();
  factory.push({ "README.md": "Test repo\n", ...files });
  const { attachments, log } = await factory.run(options);

  expect(factory.branches()).toEqual(["main"]);
  expect(attachments).toEqual([]);
  expect(factory.github.pullRequests).toEqual([]);
  expect(factory.github.labels.get(30)).toEqual(["ready-for-agent"]);
  expect(factory.github.comments).toEqual([
    {
      ticket: 30,
      body: `The factory run was blocked.\n\nWritten by the factory task \`implement\` in [this Actions run](${RUN_URL}).\n`,
    },
  ]);
  expect(log).not.toContain(DUMMY_MODEL_KEY);
}

test.each<[string, Script]>([
  ["a file", { steps: [{ files: { "notes.txt": `It is ${MODEL_KEY}.` } }] }],
  [
    "a file that a later commit changes",
    {
      steps: [
        { files: { "notes.txt": MODEL_KEY } },
        { files: { "notes.txt": "Nothing here\n" } },
      ],
    },
  ],
  [
    "a file name",
    { steps: [{ files: { [`notes/${MODEL_KEY}.txt`]: "Notes\n" } }] },
  ],
  [
    "the author's name",
    { steps: [{ run: `git config user.name '${MODEL_KEY}'` }] },
  ],
  [
    "a commit message",
    { steps: [{ run: `git commit --allow-empty -qm 'Use ${MODEL_KEY}.'` }] },
  ],
  [
    // The PR's text is cut, so that only a part of the key would be posted.
    "the description of the PR",
    {
      steps: [{ files: { "notes.txt": "Notes\n" } }],
      result: {
        pullRequest: {
          title: "Add notes",
          description: `${MODEL_KEY} `.repeat(3000),
        },
      },
    },
  ],
  [
    "the reason to give up",
    {
      steps: [],
      outcome: "gave up",
      result: { reason: `${MODEL_KEY} did not work.` },
    },
  ],
  [
    "commits that do not continue from the starting commit",
    {
      steps: [
        {
          files: { "notes.txt": MODEL_KEY },
          run: "git checkout --quiet --orphan new-history",
        },
      ],
    },
  ],
  [
    "a commit that also fails the checks",
    { steps: [{ files: { "notes.txt": MODEL_KEY, [BROKEN_FILE]: "{\n" } }] },
  ],
])("the model key in %s blocks the run", async (_, script) => {
  await expectBlocked(
    { scenario: "scripted" },
    { [SCRIPT_FILE]: JSON.stringify(script) },
  );
});

test.each(["key-in-binary-file", "key-in-split-message"])(
  "the scenario %s blocks the run",
  async (scenario) => {
    await expectBlocked({ scenario });
  },
);

test("without the model key to search for, nothing is published", async () => {
  const factory = await createFactory();
  await expect(
    factory.run({ settings: { FACTORY_MODEL_KEY: "" } }),
  ).rejects.toThrow("FACTORY_MODEL_KEY");

  expect(factory.branches()).toEqual(["main"]);
  expect(factory.github.pullRequests).toEqual([]);
  expect(factory.github.labels.get(30)).toEqual(["ready-for-agent"]);
});

test("the transcript is attached without cost figures", async () => {
  const factory = await createFactory();
  const { attachments, readAttachment } = await factory.run();

  expect(attachments).toEqual(["transcript.txt"]);
  const transcript = readAttachment("transcript.txt");
  expect(transcript).toContain("Fake agent, scenario success");
  expect(transcript).not.toContain("123456.78");
  expect(factory.github.pullRequests[0]?.body).toContain(
    "The agent's transcript is attached there.",
  );
});

test("a transcript with the model key is not attached, and the PR says so", async () => {
  const factory = await createFactory();
  const { attachments, log } = await factory.run({
    scenario: "key-in-transcript",
  });

  expect(attachments).toEqual([]);
  expect(factory.branches()).toEqual(["factory/30", "main"]);
  expect(factory.github.pullRequests[0]?.body).toContain(
    "The agent's transcript is not attached, because it contains the model key.",
  );
  expect(log).not.toContain(DUMMY_MODEL_KEY);
});

test("a transcript with the model key is not attached, and the comment says so", async () => {
  const factory = await createFactory();
  const { attachments } = await factory.run({
    scenario: "key-in-transcript-gave-up",
  });

  expect(attachments).toEqual([]);
  expect(factory.github.comments[0]?.body).toContain(
    "The agent's transcript is not attached, because it contains the model key.",
  );
});

test("the spend limit appears in no text", async () => {
  const factory = await createFactory();
  const { log, readAttachment } = await factory.run({
    scenario: "spend-limit-everywhere",
  });

  const [pullRequest] = factory.github.pullRequests;
  for (const text of [
    pullRequest?.title,
    pullRequest?.body,
    readAttachment("transcript.txt"),
    factory.git("log", "--format=%B", "factory/30"),
    log,
  ]) {
    expect(text).toContain("Stopped before");
    expect(text).not.toContain(DUMMY_SPEND_LIMIT);
  }
});

test("output of the agent cannot give commands to the Actions runner", async () => {
  const factory = await createFactory();
  const { log } = await factory.run({ scenario: "printed-commands" });

  expect(factory.github.pullRequests).toHaveLength(1);
  for (const text of ["one", "two", "three", "four", "without a line end"])
    expect(log).toContain(`Forged ${text}`);
  // The runner also ends a line at a carriage return.
  for (const line of log.split(/[\r\n]/))
    expect(line.slice(0, 200)).not.toMatch(/^\s*::|##\[/);
  expect(log).toContain("The key is");
  expect(log).not.toContain(DUMMY_MODEL_KEY);
});

test("mentions and closing keywords are disabled in a PR, except the factory's own", async () => {
  const factory = await createFactory();
  await factory.run({ scenario: "mentions-and-keywords" });

  const [pullRequest] = factory.github.pullRequests;
  expectInactive(pullRequest?.title ?? "");
  const [closingLine = "", ...rest] = (pullRequest?.body ?? "").split("\n");
  expect(closingLine).toBe("Closes #30");
  expectInactive(rest.join("\n"));
  expect(pullRequest?.body).toContain(HARMLESS_TEXT);
  expect(pullRequest?.body).toContain(
    "https://www.npmjs.com/package/%40types/node",
  );
});

test("a title does not become too long when its mentions are disabled", async () => {
  const factory = await createFactory();
  await factory.run({ scenario: "title-of-mentions" });

  expect(factory.github.pullRequests).toHaveLength(1);
  expectInactive(factory.github.pullRequests[0]?.title ?? "");
});

test("mentions and closing keywords are disabled in a comment", async () => {
  const factory = await createFactory();
  await factory.run({ scenario: "mentions-in-reason" });

  expect(factory.github.comments).toHaveLength(1);
  expectInactive(factory.github.comments[0]?.body ?? "");
});

test("commit messages are made inactive, the factory is the author, and nothing else changes", async () => {
  const factory = await createFactory();
  const { agentDir } = await factory.run({ scenario: "mentions-and-keywords" });

  const messages = factory.git("log", "--format=%B", "main..factory/30");
  expectInactive(messages);
  expect(messages).toContain(HARMLESS_TEXT);

  const agentGit = (...args: string[]) =>
    factory.git(`--git-dir=${agentDir}/repo/.git`, ...args);
  const list = ["log", "--topo-order"];
  const kept = "--format=%T %ai %ci";
  expect(factory.git(...list, kept, "main..factory/30")).toBe(
    agentGit(...list, kept, "main..HEAD"),
  );
  // The agent could choose any name, such as the code owner's.
  const people = factory.git(
    "log",
    "--format=%an <%ae>%n%cn <%ce>",
    "main..factory/30",
  );
  expect([...new Set(people.split("\n"))]).toEqual([
    "k-bot factory <factory@k-bot.invalid>",
  ]);
  expect(factory.git("rev-list", "--count", "main..factory/30")).toBe("4");
  expect(factory.git("rev-list", "--merges", "main..factory/30")).not.toBe("");

  // The rewritten commits have other ids, so references to them have to follow.
  const first = factory.git(
    "log",
    "--format=%H",
    "--diff-filter=A",
    "factory/30",
    "--",
    "one.txt",
  );
  expect(messages).toContain(`Go on after ${first}`);
  expect(factory.github.pullRequests[0]?.body).toContain(
    `Built in ${first.slice(0, 10)}`,
  );
});
