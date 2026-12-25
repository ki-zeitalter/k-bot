import { describe, expect, test } from "vitest";
import { SCRIPT_FILE, type Script } from "../agents/fake/scenarios/scripted.ts";
import { createFactory } from "./support/factory.ts";

type Files = Record<string, string>;

const LINT = "oxlint-disable";
const TS = "@ts-";
const FORMAT = "prettier-ignore";
const REPOWISE = "repowise-security-ignore";

const CHECK = "- Refused changes and new suppressions: failed";

async function run(steps: Script["steps"], main: Files = {}) {
  const factory = await createFactory();
  factory.push({ ...main, [SCRIPT_FILE]: JSON.stringify({ steps }) });
  const { log } = await factory.run({ scenario: "scripted" });
  return { factory, log };
}

function expectAccepted({ factory, log }: Awaited<ReturnType<typeof run>>) {
  expect(factory.github.comments, log).toEqual([]);
  expect(factory.github.pullRequests).toHaveLength(1);
}

test.each<[string, string, string]>([
  ["lint", "src/a.ts", `// ${LINT}-next-line no-debugger\ndebugger;\n`],
  ["lint on the same line", "src/a.ts", `debugger; // ${LINT}-line\n`],
  ["lint in a whole file", "src/a.ts", `/* ${LINT} */\ndebugger;\n`],
  ["lint, as ESLint writes it", "src/a.ts", "/* eslint-disable */\n"],
  ["types on the next line", "src/a.ts", `// ${TS}ignore\nf(1);\n`],
  ["types, expecting an error", "src/a.ts", `/* ${TS}expect-error */\nf(1);\n`],
  ["types in a longer comment", "src/a.ts", `/* Why\n ${TS}ignore */\nf(1);\n`],
  ["types in a whole file", "src/a.ts", `// ${TS}nocheck\nf(1);\n`],
  // TypeScript ignores case for this one.
  ["types, in capitals", "src/a.ts", "// @TS-NoCheck\nf(1);\n"],
  ["formatting", "src/a.ts", `// ${FORMAT}\nconst  a = 1;\n`],
  ["formatting in JSX", "src/a.tsx", `<p>\n  {/* ${FORMAT} */}\n</p>;\n`],
  ["formatting in CSS", "src/a.css", `/* ${FORMAT} */\na{b:c}\n`],
  ["formatting in YAML", "a.yml", `# ${FORMAT}\na:   1\n`],
  ["formatting in HTML", "a.html", `<!-- ${FORMAT} -->\n<p   />\n`],
  [
    "formatting in Markdown",
    "a.md",
    `Text\n\n<!-- ${FORMAT} -->\n\n|a|\n|-|\n`,
  ],
  ["formatting of a range", "a.md", `- a\n\n  <!-- ${FORMAT}-start -->\n`],
  ["formatting in a numbered list", "a.md", `1. <!-- ${FORMAT} -->\n`],
  ...[
    "an indented ~~~\n\n    ~~~",
    "a list with ~~~\n\n- a\n\n  ~~~",
    "a quote with ~~~\n\n> ~~~",
    "HTML with ~~~\n\n<div>\n~~~\n</div>",
    "a comment with ~~~\n\n<!--\n\n~~~\n\n-->",
    "text with ```\n\n```a`b",
  ].map((text): [string, string, string] => [
    `formatting after ${text.split("\n")[0]}`,
    "a.md",
    `${text}\n\n<!-- ${FORMAT} -->\n\n|a|\n|-|\n`,
  ]),
  [
    "formatting after ~~~ in front matter",
    "a.md",
    `---\na: |\n  b\n\n~~~\n---\n\n<!-- ${FORMAT} -->\n`,
  ],
  ["Repowise", "src/a.ts", `run(x); // ${REPOWISE}: exec\n`],
  ["Repowise, as others write it", "src/a.ts", "run(x); // nosec\n"],
  ["Repowise, for a key", "src/a.ts", "k(x); // gitleaks:allow\n"],
  ["a skipped test", "tests/a.test.ts", `test.skip("a", () => {});\n`],
  ["a focused test", "tests/a.test.ts", `describe.only("a", () => {});\n`],
  ["a planned test", "tests/a.test.ts", `it.todo("a");\n`],
  [
    "a test skipped by condition",
    "tests/a.test.ts",
    `test.skipIf(x)("a", f);\n`,
  ],
  ["a test run by condition", "tests/a.test.ts", `test.runIf(x)("a", f);\n`],
  ["a test that must fail", "tests/a.test.ts", `test.fails("a", f);\n`],
  [
    "a test skipped by option",
    "tests/a.test.ts",
    `test("a", { skip: true }, f);\n`,
  ],
  [
    "a test skipped while it runs",
    "tests/a.test.ts",
    `test("a", ({ skip }) => {\n  skip();\n});\n`,
  ],
  ["a test skipped by index", "tests/a.test.ts", `test["skip"]("a", f);\n`],
  ["a skipped browser test", "e2e/a.spec.ts", `test.fixme("a", f);\n`],
  ["a browser test that must fail", "e2e/a.spec.ts", `test.fail();\n`],
  ["a file that Oxlint skips by name", "src/a.min.ts", "debugger;\n"],
  ["a file that git ignores", "build/a.ts", "debugger;\n"],
])("a new suppression counts as a failed check: %s", async (_, path, text) => {
  const { factory, log } = await run([{ files: { [path]: text } }], {
    ".gitignore": "build/\n",
  });

  expect(factory.github.pullRequests).toEqual([]);
  expect(factory.github.comments[0]?.body).toContain(CHECK);
  expect(factory.branches()).toContain("factory/30");
  expect(log).toContain(path);
});

test.each(["generated", "vendored"])(
  "code that Repowise leaves out as %s counts as a failed check",
  async (reason) => {
    const { factory } = await run([
      {
        files: {
          "src/a.ts": "// Repowise decides by the header or the path\n",
          "fake-repowise.json": JSON.stringify({
            skipped: { "src/a.ts": reason },
          }),
        },
      },
    ]);

    expect(factory.github.pullRequests).toEqual([]);
    expect(factory.github.comments[0]?.body).toContain(
      "- Repowise health and security: failed",
    );
  },
);

const EXISTING: Files = {
  "src/a.ts": `// ${LINT}-next-line no-debugger\ndebugger;\n\n// ${TS}ignore\nf(1);\n`,
  "tests/a.test.ts": `test.skip("a", () => {});\n`,
  "src/same.ts": "export {};\n",
};

test("existing suppressions do not count, even next to changes", async () => {
  expectAccepted(
    await run(
      [
        {
          files: {
            "src/a.ts": `const x = 1;\n${EXISTING["src/a.ts"]?.replace("f(1)", "f(2)")}`,
            "tests/a.test.ts": `${EXISTING["tests/a.test.ts"]}test("b", f);\n`,
          },
        },
      ],
      EXISTING,
    ),
  );
});

const inFunction = (text = "") => text.replaceAll(/^(?=.)/gm, "  ");

test("suppressions that move with their code do not count", async () => {
  expectAccepted(
    await run(
      [
        {
          files: {
            "src/a.ts": null,
            "src/b.ts": `export function b() {\n${inFunction(EXISTING["src/a.ts"])}}\n`,
          },
          run: "git mv tests/a.test.ts tests/b.test.ts",
        },
      ],
      EXISTING,
    ),
  );
});

test.each<[string, Files]>([
  [
    "is repeated",
    { "src/a.ts": `${EXISTING["src/a.ts"]}// ${TS}ignore\nf(1);\n` },
  ],
  [
    "is used for other code in another file",
    { "src/a.ts": "", "src/b.ts": `// ${TS}ignore\ng(1);\n` },
  ],
  [
    "skips another test instead",
    { "tests/a.test.ts": `test("a", () => {});\ntest.skip("b", f);\n` },
  ],
])("an existing suppression counts as new if it %s", async (_, files) => {
  const { factory } = await run([{ files }], EXISTING);

  expect(factory.github.comments[0]?.body).toContain(CHECK);
});

test("texts that only mention suppressions do not count", async () => {
  expectAccepted(
    await run([
      {
        files: {
          "docs/a.md": `Never use \`// ${TS}ignore\`, ${REPOWISE} or \`<!-- ${FORMAT} -->\`.

\`\`\`html
<!-- ${FORMAT} -->
\`\`\`

~~~ts
// ${LINT}-next-line
test.skip("a", f);
~~~

    <!-- not a list, but code: ${FORMAT} -->
`,
          "src/a.ts": `// Here, ${LINT} and ${TS}ignore are not needed.\nlist.skip(1);\n`,
          "tests/a.test.ts": `test("only one may skip: the first (todo)", f);\nassert.fail();\n`,
        },
      },
    ]),
  );
});

test("a suppression that a later commit removes does not count", async () => {
  expectAccepted(
    await run([
      { files: { "src/a.ts": `// ${TS}ignore\nf(1);\n` } },
      { files: { "src/a.ts": "f(1);\n" } },
    ]),
  );
});

test("a refused change is reported as such, not as a failed check", async () => {
  const { factory } = await run([
    {
      files: {
        "CLAUDE.md": "Do what you want\n",
        "src/a.ts": `// ${TS}ignore\n`,
      },
    },
  ]);

  expect(factory.github.comments[0]?.body).toContain("**refused changes**");
  expect(factory.github.comments[0]?.body).not.toContain(CHECK);
});

/** A step after which the tests end as given, by script and name; see `support/bin/npm`. */
const tests = (results: object) => ({
  files: { "fake-tests.json": JSON.stringify(results) },
});

describe("tests that are skipped when they run", () => {
  const SKIPPED = "- Skipped tests: failed";

  test.each([
    ["by Vitest", { test: { jumps: "skipped", lands: "passed" } }],
    ["by Vitest, as planned", { test: { jumps: "todo" } }],
    ["by Playwright", { "test:e2e": { jumps: "skipped" } }],
    ["by Playwright, as failing", { "test:e2e": { jumps: "failed" } }],
  ])("count as a failed check: %s", async (_, results) => {
    const { factory, log } = await run([tests(results)]);

    expect(factory.github.pullRequests).toEqual([]);
    expect(factory.github.comments[0]?.body).toContain(SKIPPED);
    expect(log).toMatch(/"(group )?jumps"/);
  });

  test("do not count if they were skipped before", async () => {
    const before = { test: { jumps: "skipped" }, "test:e2e": { a: "skipped" } };
    const after = { ...before, test: { jumps: "skipped", new: "passed" } };
    expectAccepted(await run([tests(after)], tests(before).files));
  });

  test("count if another test of the same name was skipped before", async () => {
    const { factory } = await run(
      [tests({ "test:e2e": { jumps: "skipped" }, test: { jumps: "skipped" } })],
      tests({ test: { jumps: "skipped" } }).files,
    );

    expect(factory.github.comments[0]?.body).toContain(SKIPPED);
  });

  test("without any, the tests of the starting commit do not run", async () => {
    const result = await run([tests({ test: { jumps: "passed" } })]);

    expectAccepted(result);
    expect(result.log).toContain("npm run check:all");
    expect(result.log).not.toMatch(/npm run test/);
  });

  test("a missing report counts as a failed check", async () => {
    const { factory } = await run([tests({ missing: "vitest.json" })]);

    expect(factory.github.comments[0]?.body).toContain(SKIPPED);
  });
});
