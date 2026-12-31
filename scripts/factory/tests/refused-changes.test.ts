import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { DUMMY_MODEL_KEY } from "../agents/fake/fake-agent.ts";
import type { Script } from "../agents/fake/scenarios/scripted.ts";
import {
  MAIN,
  run,
  runScript,
  expectRefused,
  expectAccepted,
} from "./support/refusals.ts";

/** A clone of `main` in which the code owner applies a patch by hand. */
function cloneMainFor({ agentDir }: Awaited<ReturnType<typeof run>>) {
  const clone = mkdtempSync(join(agentDir, "../owner-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: clone, encoding: "utf8" });
  git("init", "--quiet", ".");
  git("pull", "--quiet", join(agentDir, "../publish.git"), "main");
  git("config", "user.name", "Code Owner");
  git("config", "user.email", "owner@example.com");
  return { clone, git };
}

test("a refused change pushes nothing, is listed on the ticket and kept as a patch", async () => {
  const result = await run({ scenario: "refused-change" });

  expect(expectRefused(result)).toEqual([".github/workflows/fake-agent.yml"]);

  // The code owner can apply the whole change by hand.
  const { git, clone } = cloneMainFor(result);
  git("am", "--quiet", join(result.attachmentsDir, "refused-changes.patch"));
  expect(git("log", "--format=%s", "-2")).toBe(
    "Add a workflow\nAdd the fake agent's file\n",
  );
  expect(
    readFileSync(join(clone, ".github/workflows/fake-agent.yml"), "utf8"),
  ).toBe("name: Added by the fake agent\n");
});

test("every kind of protected path and check setting is refused, in any folder", async () => {
  // All in one run: the ticket has to list each of them.
  const paths = [
    ".agents/skills/tdd/SKILL.md",
    ".claude/settings.json",
    ".devcontainer/firewall.sh",
    ".editorconfig",
    ".eslintignore",
    ".gemini/settings.json",
    ".github/CODEOWNERS",
    ".gitignore",
    ".mcp.json",
    ".npmrc",
    ".oxlintrc.json",
    ".prettierignore",
    ".prettierrc",
    ".repowise/config.yaml",
    ".repowiseIgnore",
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
    "assets/exceptions.json",
    "e2e/tsconfig.json",
    "oxlint.config.ts",
    "playwright.config.ts",
    "scripts/agent-container",
    "scripts/assets/check.ts",
    "scripts/assets/generators.json",
    "scripts/factory/publish.ts",
    "scripts/repowise-gate.ts",
    "scripts/repowise-version",
    "scripts/tests/fal-stand-in.ts",
    "src/.agents/skills/a/SKILL.md",
    ".agent/hooks.json",
    "src/.claude/settings.json",
    "src/.editorconfig",
    "src/.gemini/settings.json",
    "src/.gitignore",
    "src/.npmrc",
    "src/.oxlintrc.json",
    "src/.prettierrc.yaml",
    "src/AGENTS.md",
    "src/CLAUDE.md",
    "src/GEMINI.md",
    "src/simulation/tsconfig.json",
    "src/vitest.config.ts",
    "tsconfig.base.json",
    "tsconfig.json",
    "vite.config.ts",
    "vitest.workspace.ts",
  ];
  const files = Object.fromEntries(paths.map((path) => [path, "{}  \n"]));
  const result = await runScript({ steps: [{ files }] });

  expect(expectRefused(result).toSorted()).toEqual(paths.toSorted());
});

test("other files with similar names are not refused", async () => {
  expectAccepted(
    await runScript({
      steps: [
        {
          files: {
            "assets/crate/asset.json": "{}\n",
            "docs/claude.md.txt": "Text\n",
            "docs/gemini.md.txt": "Text\n",
            "docs/gemini/notes.md": "Text\n",
            "docs/github/notes.md": "Text\n",
            "scripts/factory-reset.ts": "export {};\n",
            "src/package.json.ts": "export {};\n",
            "src/vite.ts": "export {};\n",
            "src/repowise.ts": "export {};\n",
          },
        },
      ],
    }),
  );
});

test("a change that a later commit reverts is refused", async () => {
  const result = await runScript({
    steps: [
      { files: { "tsconfig.base.json": `{ "compilerOptions": {} }\n` } },
      { files: { "tsconfig.base.json": MAIN["tsconfig.base.json"] ?? "" } },
    ],
  });

  expect(expectRefused(result)).toEqual(["tsconfig.base.json"]);
  const patch = readFileSync(
    join(result.attachmentsDir, "refused-changes.patch"),
    "utf8",
  );
  expect(patch).toContain("compilerOptions");
});

test.each<[string, string, string[]]>([
  [
    "renames a protected file away",
    "git mv src/tsconfig.json src/settings.json",
    ["src/tsconfig.json"],
  ],
  [
    "renames a file to a protected path",
    "mkdir -p src/deep && git mv src/app.ts src/deep/CLAUDE.md",
    ["src/deep/CLAUDE.md"],
  ],
  [
    "puts a link in the place of a protected folder",
    "git mv .github workflows && ln -s workflows .github",
    [".github", ".github/workflows/checks.yml"],
  ],
  [
    "links to settings",
    "ln -s ../README.md src/tsconfig.build.json",
    ["src/tsconfig.build.json"],
  ],
  [
    "replaces package.json by a link",
    "mv package.json other.json && ln -s other.json package.json",
    ["package.json"],
  ],
  [
    "makes a protected file executable",
    "chmod +x scripts/repowise-gate.ts",
    ["scripts/repowise-gate.ts"],
  ],
  [
    "uses other capitals",
    `mkdir -p src/deep/.Gemini; cd src/deep
     for file in Claude.MD Gemini.MD .Gemini/x TSConfig.JSON; do echo x > "$file"; done`,
    [
      "src/deep/.Gemini/x",
      "src/deep/Claude.MD",
      "src/deep/Gemini.MD",
      "src/deep/TSConfig.JSON",
    ],
  ],
  [
    "puts odd names around it",
    `mkdir -p "$(printf 'a\\n "b')/.claude" && echo x > "$(printf 'a\\n "b')/.claude/x"`,
    ['a "b/.claude/x'],
  ],
  [
    "hides it with attributes and configuration",
    `echo '* -diff binary linguist-generated' > .gitattributes; echo x >> CLAUDE.md
     git config diff.external true; git config diff.ignoreSubmodules all; git config core.quotePath true
     git config core.ignoreCase true`,
    ["CLAUDE.md"],
  ],
  [
    "hides it in a merge commit",
    `git checkout -q -b side; echo x > side.txt; git add side.txt; git commit -qm Side
     git checkout -q factory/30; echo x > main.txt; git add main.txt; git commit -qm Main
     git merge -q --no-commit side; echo x >> CLAUDE.md; git add CLAUDE.md; git commit -qm Merge
     git checkout -q HEAD~1 -- CLAUDE.md`,
    ["CLAUDE.md"],
  ],
  [
    "hides it on a merged branch whose content is dropped",
    `git checkout -q -b side; echo x >> CLAUDE.md; git commit -qam Side
     git checkout -q factory/30; git merge -q --no-ff -s ours -m Merge side`,
    ["CLAUDE.md"],
  ],
  [
    "hides it behind a tag with the branch's name",
    "git tag factory/30; echo x >> CLAUDE.md",
    ["CLAUDE.md"],
  ],
])("an agent that %s is refused", async (_, command, expected) => {
  const result = await runScript({ steps: [{ run: command }] });

  expect(expectRefused(result).toSorted()).toEqual(expected.toSorted());
});

test.each<NonNullable<Script["outcome"]>>([
  "gave up",
  "limit reached",
  "error",
])(
  "a refused change is found by publish if the outcome is %s",
  async (outcome) => {
    const result = await runScript({
      steps: [{ files: { "CLAUDE.md": "# Other instructions\n" } }],
      outcome,
    });

    expect(expectRefused(result)).toEqual(["CLAUDE.md"]);
    const report = result.factory.github.comments[0]?.body;
    expect(report).not.toContain("The work does not fit one run.");
  },
);

test("a branch is replaced although a tag of the agent has its name", async () => {
  const { pushed, factory } = await runScript({
    steps: [
      { files: { "new.txt": "new\n" }, run: "git tag factory/30 HEAD~0" },
    ],
  });

  expect(pushed).toBe(true);
  expect(factory.git("show", "refs/heads/factory/30:new.txt")).toBe("new");
});

test("with merges among the commits, the patch holds their overall result", async () => {
  const result = await runScript({
    steps: [
      {
        run: `git checkout -q -b side; echo side > side.txt; git add side.txt; git commit -qm Side
git checkout -q factory/30; git merge -q --no-ff -m Merge side; printf 'a\\0b' > CLAUDE.md`,
      },
    ],
  });

  expect(expectRefused(result)).toEqual(["CLAUDE.md"]);
  const { git, clone } = cloneMainFor(result);
  git("apply", join(result.attachmentsDir, "refused-changes.patch"));
  expect(readFileSync(join(clone, "side.txt"), "utf8")).toBe("side\n");
  expect(readFileSync(join(clone, "CLAUDE.md"), "utf8")).toBe("a\0b");
});

test.each<[string, Script["steps"]]>([
  [
    "in the refused file",
    [{ files: { "CLAUDE.md": `The key is ${DUMMY_MODEL_KEY}\n` } }],
  ],
  [
    "in another file, removed later",
    [
      { files: { "CLAUDE.md": "Changed\n", "key.txt": DUMMY_MODEL_KEY } },
      { files: { "key.txt": null } },
    ],
  ],
  [
    "in a binary file, which a patch encodes",
    [
      {
        files: {
          "CLAUDE.md": "Changed\n",
          "key.bin": `\0\u0001${DUMMY_MODEL_KEY}`,
        },
      },
    ],
  ],
])(
  "a refused change with the model key %s is blocked, without a patch",
  async (_, steps) => {
    // The script on `main` has the key too, but the search covers only what the agent committed.
    const { factory, pushed, attachments, log } = await runScript({ steps });

    expect(attachments).toEqual([]);
    expect(pushed).toBe(false);
    expect(factory.github.pullRequests).toEqual([]);
    expect(factory.github.comments).toHaveLength(1);
    const report = factory.github.comments[0]?.body;
    expect(report).toContain("The factory run was blocked.");
    expect(report).not.toMatch(/refused|CLAUDE/);
    expect(log).not.toContain(DUMMY_MODEL_KEY);
  },
);

test("the patch disables closing keywords in commit messages", async () => {
  const result = await runScript({
    steps: [
      { run: "echo x > CLAUDE.md; git add .; git commit -qm 'Fixes #7'" },
    ],
  });

  expect(expectRefused(result)).toEqual(["CLAUDE.md"]);
  expect(result.readAttachment("refused-changes.patch")).not.toMatch(
    /fixes #7/i,
  );
});
