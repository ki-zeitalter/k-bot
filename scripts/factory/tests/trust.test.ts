import { existsSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { createFactory, RUN_URL, type RunOptions } from "./support/factory.ts";
import { at, TRIGGER_LABEL, TRUSTED_AUTHOR } from "./support/github.ts";

const LABELS_BEFORE = ["ready-for-agent", TRIGGER_LABEL];
const STRANGER = "stranger";

const edit = (time: string, by: string | null) => ({
  edits: [{ at: at(time), by, body: `Edited at ${time} by ${by}` }],
});
const rename = (time: string, by: string | null) => ({
  renames: [{ at: at(time), by, title: `Renamed at ${time} by ${by}` }],
});

/** Runs the factory and returns what became visible outside. */
async function runFactory(options: RunOptions) {
  const factory = await createFactory();
  const run = await factory.run({
    ...options,
    ticket: { number: 30, ...options.ticket },
  });
  return {
    ...run,
    branches: factory.branches(),
    pullRequests: factory.github.pullRequests,
    /** The fake agent quotes the texts it was given in its PR. */
    seenByAgent: factory.github.pullRequests[0]?.body ?? "",
    comments: factory.github.comments,
    labels: factory.github.labels.get(30),
  };
}

type Outcome = Awaited<ReturnType<typeof runFactory>>;

function expectNoTrace(outcome: Outcome, labels: string[]) {
  expect(outcome.branches).toEqual(["main"]);
  expect(outcome.pullRequests).toEqual([]);
  expect(outcome.comments).toEqual([]);
  expect(outcome.labels).toEqual(labels);
}

function expectRefusal(outcome: Outcome, reason: RegExp) {
  expect(outcome.branches).toEqual(["main"]);
  expect(outcome.pullRequests).toEqual([]);
  expect(existsSync(outcome.agentDir)).toBe(false);
  expect(outcome.comments).toHaveLength(1);
  expect(outcome.comments[0]?.ticket).toBe(30);
  expect(outcome.comments[0]?.body).toMatch(reason);
  expect(outcome.comments[0]?.body).toContain("implement");
  expect(outcome.comments[0]?.body).toContain(RUN_URL);
  expect(outcome.labels).toEqual(["ready-for-agent"]);
}

describe("who may start a run", () => {
  test.each([STRANGER, "code-owner[bot]"])(
    "a label applied by %s leaves only a note in the log",
    async (labelledBy) => {
      const outcome = await runFactory({ labelledBy });
      expectNoTrace(outcome, LABELS_BEFORE);
      expect(outcome.log).toContain(labelledBy);
    },
  );

  test("a re-run by an untrusted account leaves only a note in the log", async () => {
    const outcome = await runFactory({ rerun: { by: STRANGER } });
    expectNoTrace(outcome, LABELS_BEFORE);
    expect(outcome.log).toContain(STRANGER);
  });

  test("a trusted re-run does not make up for an untrusted label", async () => {
    const outcome = await runFactory({
      labelledBy: STRANGER,
      rerun: { by: TRUSTED_AUTHOR },
    });
    expectNoTrace(outcome, LABELS_BEFORE);
  });

  test("re-running only failed jobs does not get around the trust check", async () => {
    const factory = await createFactory();
    await expect(
      factory.run({
        ticket: { number: 30 },
        rerun: { by: STRANGER, onlyFailedJobs: true },
      }),
    ).rejects.toThrow(/`stranger` is not a trusted author/);
    expect(factory.github.comments).toEqual([]);
    expect(factory.github.labels.get(30)).toEqual(LABELS_BEFORE);
  });

  test.each(["ready-for-agent", "factory:explore"])(
    "the label %s starts nothing",
    async (label) => {
      expectNoTrace(await runFactory({ label }), ["ready-for-agent", label]);
    },
  );

  test("the list of trusted authors is the one on main", async () => {
    const list = "scripts/factory/trusted-authors.json";
    const factory = await createFactory();
    factory.push({ [list]: `["${STRANGER}"]` }, "other-branch");
    await factory.run({ labelledBy: STRANGER, checkout: "other-branch" });
    expect(factory.github.pullRequests).toEqual([]);
    expect(factory.github.comments).toEqual([]);

    factory.push({ [list]: `["${TRUSTED_AUTHOR}", "${STRANGER}"]` });
    await factory.run({ labelledBy: STRANGER });
    expect(factory.github.pullRequests).toHaveLength(1);
  });
});

describe("the ticket", () => {
  test.each<[string, RunOptions["ticket"]]>([
    ["written by a stranger", { author: STRANGER }],
    ["written by a deleted account", { author: null }],
    ["written by an App", { author: "code-owner[bot]" }],
    [
      "written by a stranger, then edited by a trusted author",
      {
        author: STRANGER,
        edits: [{ at: at("11:00"), by: TRUSTED_AUTHOR, body: "Checked" }],
        renames: [{ at: at("11:00"), by: TRUSTED_AUTHOR, title: "Checked" }],
      },
    ],
    [
      "edited by a stranger after a trusted edit",
      {
        edits: [
          { at: at("11:00"), by: TRUSTED_AUTHOR, body: "Trusted" },
          { at: at("11:01"), by: STRANGER, body: "Changed" },
        ],
      },
    ],
    [
      "edited by an unknown account",
      { edits: [{ at: at("11:00"), by: null, body: "Changed" }] },
    ],
    [
      "edited, but GitHub does not list the edits",
      { ...edit("11:00", TRUSTED_AUTHOR), editsUnknown: true },
    ],
    [
      "renamed by a stranger",
      { renames: [{ at: at("11:00"), by: STRANGER, title: "Changed" }] },
    ],
    [
      "renamed by a stranger, then its body edited by a trusted author",
      {
        renames: [{ at: at("11:00"), by: STRANGER, title: "Changed" }],
        edits: [{ at: at("11:30"), by: TRUSTED_AUTHOR, body: "Trusted" }],
      },
    ],
    [
      "its body edited by a stranger, then renamed by a trusted author",
      {
        edits: [{ at: at("11:00"), by: STRANGER, body: "Changed" }],
        renames: [{ at: at("11:30"), by: TRUSTED_AUTHOR, title: "Trusted" }],
      },
    ],
    [
      "edited by a stranger in the second of the label",
      { edits: [{ at: at("12:00:00"), by: STRANGER, body: "Changed" }] },
    ],
  ])("is refused if %s", async (_, ticket) => {
    expectRefusal(await runFactory({ ticket }), /trusted author/);
  });

  test("is refused if the label event has a text from after the label", async () => {
    const outcome = await runFactory({
      ticket: {
        edits: [{ at: at("12:00:01"), by: STRANGER, body: "Changed" }],
      },
      labelledText: { body: "Changed" },
    });
    expectRefusal(outcome, /body/);
  });

  test("is accepted if a trusted author edited it in the second of the label", async () => {
    const { seenByAgent } = await runFactory({
      ticket: edit("12:00:00", TRUSTED_AUTHOR),
    });
    expect(seenByAgent).toContain("Edited at 12:00:00");
  });

  test("is accepted if the last edits are by a trusted author", async () => {
    const { seenByAgent } = await runFactory({
      ticket: {
        edits: [
          { at: at("11:00"), by: STRANGER, body: "Changed" },
          { at: at("11:01"), by: TRUSTED_AUTHOR, body: "Trusted body" },
        ],
        renames: [
          { at: at("11:00"), by: STRANGER, title: "Changed" },
          { at: at("11:02"), by: TRUSTED_AUTHOR, title: "Trusted title" },
        ],
      },
    });
    expect(seenByAgent).toContain("Trusted title");
    expect(seenByAgent).toContain("Trusted body");
  });

  test.each([TRUSTED_AUTHOR, STRANGER])(
    "reaches the agent as it was labelled, without later edits by %s",
    async (by) => {
      const { seenByAgent } = await runFactory({
        ticket: {
          title: "Labelled title",
          body: "Labelled body",
          edits: [{ at: at("12:05"), by, body: "Later body" }],
          renames: [{ at: at("12:05"), by, title: "Later title" }],
        },
      });
      expect(seenByAgent).toContain("Labelled title");
      expect(seenByAgent).toContain("Labelled body");
      expect(seenByAgent).not.toContain("Later");
    },
  );

  test("may have no body", async () => {
    const { pullRequests } = await runFactory({ ticket: { body: null } });
    expect(pullRequests).toHaveLength(1);
  });

  test("is judged by the label that started the run, not by later or earlier ones", async () => {
    const { seenByAgent } = await runFactory({
      rerun: { by: TRUSTED_AUTHOR },
      ticket: {
        triggers: [
          { at: at("10:30"), by: STRANGER },
          { at: at("12:00"), by: TRUSTED_AUTHOR },
          { at: at("13:00"), by: STRANGER },
        ],
        comments: [
          { createdAt: at("11:00"), body: "Between the labels" },
          { createdAt: at("12:30"), body: "After this run's label" },
        ],
      },
    });
    expect(seenByAgent).toContain("Between the labels");
    expect(seenByAgent).not.toContain("After this run's label");
  });

  test.each([
    ["GitHub lists no label", []],
    [
      "somebody else applied the label again at once",
      [
        { at: at("12:00:00"), by: TRUSTED_AUTHOR },
        { at: at("12:00:03"), by: STRANGER },
      ],
    ],
  ])("is refused if %s", async (_, triggers) => {
    const outcome = await runFactory({ ticket: { triggers } });
    expectRefusal(outcome, /when the label was applied/);
  });
});

test("only trusted comments from before the label reach the agent", async () => {
  const { seenByAgent } = await runFactory({
    ticket: {
      comments: [
        { body: "Kept: unedited" },
        {
          body: "First version",
          edits: [
            { at: at("11:00"), by: TRUSTED_AUTHOR, body: "Kept: edited" },
          ],
        },
        { author: STRANGER, body: "Left out: stranger" },
        { author: null, body: "Left out: unknown author" },
        { author: "k-bot-factory[bot]", body: "Left out: App" },
        { createdAt: at("12:00:00"), body: "Left out: same second" },
        { createdAt: at("12:01"), body: "Left out: after the label" },
        { body: "Old", ...edit("11:00", STRANGER) },
        { body: "Old", ...edit("11:00", null) },
        { body: "Old", ...edit("12:01", TRUSTED_AUTHOR) },
        {
          author: STRANGER,
          body: "Old",
          ...edit("11:00", TRUSTED_AUTHOR),
        },
      ],
    },
  });
  expect(seenByAgent).toContain("Kept: unedited");
  expect(seenByAgent).toContain("Kept: edited");
  expect(seenByAgent).not.toContain("Left out");
  expect(seenByAgent).not.toContain("Edited at");
});

describe("the parent ticket", () => {
  const parent = { number: 24, title: "Parent title", body: "Parent body" };

  test("reaches the agent as background, without its comments", async () => {
    const { seenByAgent } = await runFactory({
      ticket: { parent: { ...parent, comments: [{ body: "Not read" }] } },
    });
    expect(seenByAgent).toContain("Parent title");
    expect(seenByAgent).toContain("Parent body");
    expect(seenByAgent).not.toContain("Not read");
  });

  test.each([
    ["written by a stranger", { author: STRANGER }],
    ["edited by a stranger", edit("11:00", STRANGER)],
    ["edited by an unknown account", edit("11:00", null)],
    ["renamed by a stranger", rename("11:00", STRANGER)],
    ["edited after the label", edit("12:05", TRUSTED_AUTHOR)],
    ["renamed after the label", rename("12:05", TRUSTED_AUTHOR)],
    ["written after the label", { createdAt: at("12:05") }],
  ])("leads to a refusal if %s", async (_, changes) => {
    const outcome = await runFactory({
      ticket: { parent: { ...parent, ...changes } },
    });
    expectRefusal(outcome, /parent ticket #24/);
  });
});

test("the agent sees only what a human reading the ticket on GitHub sees", async () => {
  const hidden = "<!-- hidden\ncomment --><!--> <!-- hidden too -->";
  const invisible = "vis\u200Bi\u{E0041}b\u202El\uFE0Fe\u00AD";
  const { seenByAgent } = await runFactory({
    ticket: {
      title: `Title ${invisible}`,
      body: `Body ${invisible}${hidden}, a < b\r\n\tindented ü 日本\n\n<!-- hidden to the end`,
      comments: [{ body: `Comment ${invisible}${hidden}` }],
      parent: {
        number: 24,
        title: `Parent title ${invisible}`,
        body: `Parent body ${invisible}${hidden}`,
      },
    },
  });
  expect(seenByAgent).toContain("Title visible");
  expect(seenByAgent).toContain("Body visible");
  expect(seenByAgent).toContain(", a < b\n\tindented ü 日本");
  expect(seenByAgent).toContain("Comment visible");
  expect(seenByAgent).toContain("Parent title visible");
  expect(seenByAgent).toContain("Parent body visible");
  expect(seenByAgent).not.toContain("hidden");
});

test("images and attachments are not downloaded", async () => {
  const factory = await createFactory();
  // The run would fail, because the fake GitHub has no such file.
  const image = `![screenshot](${factory.github.url}/user-attachments/1.png)`;
  await factory.run({ ticket: { body: image } });
  expect(factory.github.pullRequests[0]?.body).toContain(image);
});
