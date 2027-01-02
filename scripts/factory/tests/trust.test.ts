import { existsSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { createFactory, RUN_URL, type RunOptions } from "./support/factory.ts";
import {
  APP,
  at,
  FINDING_LABEL,
  TRIGGER_LABEL,
  TRUSTED_AUTHOR,
} from "./support/github.ts";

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

function expectRefusal(
  outcome: Outcome,
  reason: RegExp,
  otherLabels: string[] = [],
) {
  expect(outcome.branches).toEqual(["main"]);
  expect(outcome.pullRequests).toEqual([]);
  expect(existsSync(outcome.agentDir)).toBe(false);
  expect(outcome.comments).toHaveLength(1);
  expect(outcome.comments[0]?.ticket).toBe(30);
  expect(outcome.comments[0]?.body).toMatch(reason);
  expect(outcome.comments[0]?.body).toContain("implement");
  expect(outcome.comments[0]?.body).toContain(RUN_URL);
  expect(outcome.labels).toEqual(["ready-for-agent", ...otherLabels]);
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

const runFinding = (options: RunOptions = {}) =>
  runFactory({
    otherLabels: [FINDING_LABEL],
    ...options,
    ticket: { author: APP, body: "Split the file.", ...options.ticket },
  });

describe("an Architecture Finding", () => {
  test("becomes a PR as the App wrote it", async () => {
    const { pullRequests, seenByAgent } = await runFinding();
    expect(pullRequests).toHaveLength(1);
    expect(seenByAgent).toContain("Split the file.");
  });

  test("becomes a PR with the edits of a trusted author", async () => {
    const { seenByAgent } = await runFinding({
      ticket: {
        ...edit("11:00", TRUSTED_AUTHOR),
        ...rename("11:01", TRUSTED_AUTHOR),
      },
    });
    expect(seenByAgent).toContain("Edited at 11:00");
    expect(seenByAgent).toContain("Renamed at 11:01");
  });

  test.each<[string, RunOptions["ticket"], RegExp]>([
    ["edited by a stranger", edit("11:00", STRANGER), /body/],
    ["renamed by a stranger", rename("11:00", STRANGER), /title/],
    ["edited by another App", edit("11:00", "other[bot]"), /body/],
    ["edited by an unknown account", edit("11:00", null), /body/],
    [
      "edited, but GitHub does not list the edits",
      { ...edit("11:00", TRUSTED_AUTHOR), editsUnknown: true },
      /body/,
    ],
    [
      "edited by a stranger, then by a trusted author",
      {
        edits: [
          { at: at("11:00"), by: STRANGER, body: "Changed" },
          { at: at("11:01"), by: TRUSTED_AUTHOR, body: "Trusted" },
        ],
      },
      /body/,
    ],
    [
      "renamed by a stranger, then by a trusted author",
      {
        renames: [
          { at: at("11:00"), by: STRANGER, title: "Changed" },
          { at: at("11:01"), by: TRUSTED_AUTHOR, title: "Trusted" },
        ],
      },
      /title/,
    ],
  ])("is refused if it was %s", async (_, ticket, part) => {
    const outcome = await runFinding({ ticket });
    expectRefusal(outcome, /trusted author/, [FINDING_LABEL]);
    expect(outcome.comments[0]?.body).toMatch(part);
  });

  test("reaches the agent without a stranger's edit from after the label", async () => {
    const { seenByAgent } = await runFinding({
      ticket: edit("12:05", STRANGER),
    });
    expect(seenByAgent).toContain("Split the file.");
    expect(seenByAgent).not.toContain("Edited at");
  });

  test.each([STRANGER, APP])(
    "is not built if %s applied the label",
    async (labelledBy) => {
      const outcome = await runFinding({ labelledBy });
      expectNoTrace(outcome, [...LABELS_BEFORE, FINDING_LABEL]);
    },
  );

  test("must have the label that marks it", async () => {
    const outcome = await runFinding({ otherLabels: [] });
    expectRefusal(outcome, /not written by a trusted author/);
  });

  test.each([
    ["another App", "other[bot]"],
    ["a user with the App's name", "k-bot-factory"],
    ["a stranger", STRANGER],
  ])("must not be written by %s", async (_, author) => {
    expectRefusal(
      await runFinding({ ticket: { author } }),
      /not written by a trusted author/,
      [FINDING_LABEL],
    );
  });

  test("must be written by the App, which cannot edit tickets of others", async () => {
    expectRefusal(
      await runFinding({
        ticket: { author: TRUSTED_AUTHOR, ...edit("11:00", APP) },
      }),
      /body was not last edited by a trusted author/,
      [FINDING_LABEL],
    );
  });

  test("does not make comments by the App trusted", async () => {
    const { seenByAgent } = await runFinding({
      ticket: {
        comments: [{ body: "Kept" }, { author: APP, body: "Left out" }],
      },
    });
    expect(seenByAgent).toContain("Kept");
    expect(seenByAgent).not.toContain("Left out");
  });

  test("is not trusted as the parent of another ticket", async () => {
    const factory = await createFactory();
    const parent = { number: 24, title: "Finding", body: "B", author: APP };
    factory.github.labels.set(24, [FINDING_LABEL]);
    await factory.run({ ticket: { parent } });
    expect(factory.github.pullRequests).toEqual([]);
    expect(factory.github.comments[0]?.body).toContain("parent ticket #24");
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
        { author: APP, body: "Left out: App" },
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

test.each([
  ["an unused link definition", "A\n\n[//]: # (hidden)\n\nB", "A\n\nB"],
  [
    "unused definitions, also with a word as address",
    "A\n\n[x]: hidden\n[y]: <#> 'hidden'\n",
    "A",
  ],
  ["the text for a missing image", "A ![hidden](a.png) B", "A ![](a.png) B"],
  [
    "the text of a pasted image",
    'A <img width="9" height="9" alt="hidden" src="https://x.test/a" /> B',
    'A <img width="9" height="9" src="https://x.test/a" /> B',
  ],
])("the agent does not see %s", async (_, body, seen) => {
  const { seenByAgent } = await runFactory({ ticket: { body } });
  expect(seenByAgent).toContain(seen);
  expect(seenByAgent).not.toContain("hidden");
});

describe("a ticket with text that GitHub may not show", () => {
  test.each([
    ["a definition under a text", "A\n[//]: # (hidden)", 2],
    ["a definition over several lines", "A\n\n[x]:\n#\n(hidden)", 3],
    ["a definition with a label over two lines", "[x\ny]: # (hidden)", 1],
    ["a definition in a list", "- [x]: # (hidden)", 1],
    ["a used definition with a title", "[x]\n\n[x]: # (hidden)", 3],
    ["a footnote", "A\n\n[^1]: hidden", 3],
    ["a processing instruction", "A\n<?x hidden ?>", 2],
    ["a declaration", "A <!X hidden>", 1],
    ["a CDATA section", "A <![CDATA[ hidden ]]>", 1],
    ["an attribute", 'A <b title="hidden">b</b>', 1],
    ["an unknown tag", "A\n\nArray<hidden>", 3],
    ["a tag over two lines", "A <b\nhidden>", 1],
    ["a link with a title", 'A [a](b "hidden")', 1],
    ["a link with a title on the next line", "A [a](b\n'hidden')", 1],
    ["a link with brackets and a title", "A [a](b_(c)\\) 'hidden')", 1],
    ["a link without a text", "A [](hidden)", 1],
    ["brackets in the text of an image", "A ![a [hidden] b](c)", 1],
    ["words behind a code block's language", "```ts hidden\n```", 1],
    ["a diagram", "```mermaid\n%% hidden\n```", 1],
    // What only looks like code:
    ["code over two lines", "A ` b\nc ` <b hidden> `d`", 2],
    ["an escaped backtick", "A \\` <b hidden> `", 1],
    ["code in an HTML block", "<details>\n`<b hidden>`", 2],
    ["code in the line of a comment", "<!-- a --> `<b hidden>`", 1],
    ["code between table cells", "|a|b|\n|-|-|\n| ` | <b hidden> ` |", 3],
    ["a comment that ends code", "`<!--` --> <b hidden>`", 1],
    [
      "a comment that ends a code block",
      "```\n<!--\n```\n-->\n<b hidden>\n```",
      2,
    ],
    ["a comment with an empty line", "A ` <!--\n\n--> <b hidden> `", 3],
    ["a code block in an HTML block", "<details>\n```\n<b hidden>\n```", 2],
    ["a code block that a list ends", "- a\n  ```\n  b\nc\n```\n<b hidden>", 2],
    [
      "a code block behind a list mark",
      "- ```\n  a\n  ```\n<b hidden>\n  ```",
      1,
    ],
    ["a code block without an end", "A\n```\nb", 2],
    [
      "a deep code block under a text",
      "A\n    ```\n    <b hidden>\n    ```",
      2,
    ],
    [
      "invisible characters before a code block",
      "\u200B```\n<b hidden>\n```",
      2,
    ],
  ])("is refused, with the line of %s", async (_, body, line) => {
    const outcome = await runFactory({ ticket: { body } });
    expectRefusal(outcome, new RegExp(`Line ${line} of the ticket's body `));
    expect(outcome.comments[0]?.body).not.toContain("hidden");
  });

  test("is also refused for a comment or its parent", async () => {
    const body = "<!-- a\nb -->\n<?x hidden ?>";
    expectRefusal(
      await runFactory({ ticket: { comments: [{ body }] } }),
      /Line 3 of the comment from \S+ /,
    );
    expectRefusal(
      await runFactory({
        ticket: { parent: { number: 24, title: "P", body } },
      }),
      /Line 3 of the body of the parent ticket #24 /,
    );
  });

  test("does not matter in comments that are left out", async () => {
    const { pullRequests } = await runFactory({
      ticket: { comments: [{ author: STRANGER, body: "<?x hidden ?>" }] },
    });
    expect(pullRequests).toHaveLength(1);
  });
});

test("ordinary Markdown reaches the agent unchanged", async () => {
  const body = `# Title

Use \`Map<string, X>\` or \`\`<!X a\`b>\`\`, a < b, x <- y and <https://x.test/a>.
See [the docs](docs/a.md#b), [ref] (see [b](b_(c)) (d)) and arr[0].

- [ ] a task
  - [x] deep

    \`\`\`html
    <div title="shown">

    [x]: # (shown)
    \`\`\`
1. one
   ~~~
   <?x shown ?>
   ~~~

| a | b |
|---|---|
| \`<T>\` | 2<br>3 |

<details>
<summary>More</summary>

Press <kbd>A</kbd>

</details>

[ref]: https://x.test/ref

\`\`\`ts
const a: Set<string> = b; // "[y]: # (shown)"
\`\`\``;
  const { seenByAgent } = await runFactory({ ticket: { body } });
  expect(seenByAgent).toContain(body);
});

test("images and attachments are not downloaded", async () => {
  const factory = await createFactory();
  // The run would fail, because the fake GitHub has no such file.
  const image = `![](${factory.github.url}/user-attachments/1.png)`;
  await factory.run({ ticket: { body: image } });
  expect(factory.github.pullRequests[0]?.body).toContain(image);
});
