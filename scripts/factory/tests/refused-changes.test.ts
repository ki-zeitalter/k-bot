import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { DUMMY_MODEL_KEY } from "../agents/fake/fake-agent.ts";
import { SCRIPT_FILE, type Script } from "../agents/fake/scenarios/scripted.ts";
import { createFactory, type RunOptions } from "./support/factory.ts";

type Files = Record<string, string>;

const PACKAGE = {
  name: "test-repo",
  scripts: { "check:all": "node check.mjs" },
  dependencies: { three: "1.0.0" },
  devDependencies: { vite: "1.0.0" },
};
const packageFile = (changes: object) =>
  JSON.stringify({ ...PACKAGE, ...changes });

const registryUrl = (name: string, version: string) =>
  `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`;

/** An entry as npm writes it. */
const locked = (name: string, version: string, more: object = {}) => ({
  [`node_modules/${name}`]: {
    version,
    resolved: registryUrl(name, version),
    integrity: `sha512-${name}-${version}`,
    ...more,
  },
});

/** Vite is a check tool; `bundler` and its program for one platform come with it. */
const LOCKED = {
  ...locked("three", "1.0.0"),
  ...locked("vite", "1.0.0", {
    dev: true,
    dependencies: { bundler: "^1.0.0" },
    bin: { vite: "bin/vite.js" },
  }),
  ...locked("bundler", "1.0.0", {
    dev: true,
    optionalDependencies: { "@bundler/linux": "1.0.0" },
  }),
  ...locked("@bundler/linux", "1.0.0", { dev: true, optional: true }),
};

function lockFile(
  packages: Record<string, object>,
  { root = {}, top = {} } = {},
): string {
  const { name, dependencies, devDependencies } = PACKAGE;
  return JSON.stringify({
    name,
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name, dependencies, devDependencies, ...root },
      ...packages,
    },
    ...top,
  });
}

/** What is on `main` before the run, besides the usual test repo. */
const MAIN: Files = {
  "package.json": packageFile({}),
  "package-lock.json": lockFile(LOCKED),
  "tsconfig.base.json": "{}\n",
  "src/tsconfig.json": "{}\n",
  "src/app.ts": "export const app = 1;\n",
  "scripts/factory/publish.ts": "// publishes\n",
  "scripts/repowise-gate.ts": "// judges\n",
  ".github/workflows/checks.yml": "name: Checks\n",
  "CLAUDE.md": "# Instructions\n",
};

/** A run after an earlier one of the same ticket, so that a push would be noticed. */
async function run(options: RunOptions, files: Files = {}) {
  const factory = await createFactory();
  factory.push({ ...MAIN, ...files });
  factory.push({ "earlier.txt": "from an earlier run\n" }, "factory/30");
  const earlier = factory.git("rev-parse", "factory/30");
  const result = await factory.run(options);
  const pushed = factory.git("rev-parse", "factory/30") !== earlier;
  return { factory, pushed, ...result };
}

function runScript(script: Script, files: Files = {}) {
  return run(
    { scenario: "scripted" },
    { ...files, [SCRIPT_FILE]: JSON.stringify(script) },
  );
}

/** Checks that a run was refused, and returns the listed files. */
function expectRefused({
  factory,
  pushed,
  attachments,
}: Awaited<ReturnType<typeof run>>): string[] {
  expect(factory.github.comments).toHaveLength(1);
  const report = factory.github.comments[0]?.body ?? "";
  expect(report).toContain("Outcome: **refused changes**");
  expect(report).toContain("`refused-changes.patch`");
  expect(report).toContain("it is from an earlier run");
  expect(pushed).toBe(false);
  expect(factory.github.pullRequests).toEqual([]);
  expect(factory.github.labels.get(30)).toEqual(["ready-for-agent"]);
  expect(attachments).toEqual(["refused-changes.patch", "transcript.txt"]);
  return [...report.matchAll(/^- `+ ?(.*?) ?`+: /gm)].map(
    ([, path]) => path ?? "",
  );
}

function expectAccepted({
  factory,
  attachments,
  log,
}: Awaited<ReturnType<typeof run>>) {
  expect(factory.github.comments, log).toEqual([]);
  expect(factory.github.pullRequests).toHaveLength(1);
  expect(attachments).toEqual(["transcript.txt"]);
}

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
    "e2e/tsconfig.json",
    "oxlint.config.ts",
    "playwright.config.ts",
    "scripts/agent-container",
    "scripts/factory/publish.ts",
    "scripts/repowise-gate.ts",
    "scripts/repowise-version",
    "src/.agents/skills/a/SKILL.md",
    "src/.claude/settings.json",
    "src/.editorconfig",
    "src/.gitignore",
    "src/.npmrc",
    "src/.oxlintrc.json",
    "src/.prettierrc.yaml",
    "src/AGENTS.md",
    "src/CLAUDE.md",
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
            "docs/claude.md.txt": "Text\n",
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

test("the game's packages may change, with what npm writes into the lockfile for it", async () => {
  const dependencies = { three: "2.0.0", physics: "^1.0.0" };
  const devDependencies = {
    ...PACKAGE.devDependencies,
    "@types/three": "2.0.0",
  };
  const result = await runScript({
    steps: [
      {
        files: {
          "package.json": packageFile({ dependencies, devDependencies }),
          "package-lock.json": lockFile(
            {
              ...LOCKED,
              ...locked("three", "2.0.0"),
              ...locked("@types/three", "2.0.0", { dev: true }),
              ...locked("physics", "1.2.0-beta.1", {
                dependencies: { bundler: "^1.0.0", helper: "^2.0.0" },
                bin: { physics: "cli.js" },
              }),
              // Now needed by the game, too, so npm removes the mark.
              ...locked("bundler", "1.0.0", {
                optionalDependencies: { "@bundler/linux": "1.0.0" },
              }),
              ...locked("helper", "2.0.0"),
              "node_modules/physics/node_modules/helper": {
                version: "3.0.0",
                inBundle: true,
              },
            },
            { root: { dependencies, devDependencies } },
          ),
        },
      },
    ],
  });

  expectAccepted(result);
});

const PHYSICS = locked("physics", "1.0.0")["node_modules/physics"];

test.each<[string, string]>([
  [
    "takes a check tool from a file",
    lockFile({
      ...LOCKED,
      ...locked("vite", "1.0.0", { resolved: "file:assets/tool.tgz" }),
    }),
  ],
  [
    "takes the program of a check tool from another package",
    lockFile({
      ...LOCKED,
      ...locked("@bundler/linux", "1.0.0", {
        dev: true,
        optional: true,
        resolved: registryUrl("harmless", "1.0.0"),
      }),
    }),
  ],
  [
    "takes another version of what a check tool needs",
    lockFile({
      ...LOCKED,
      ...locked("bundler", "1.0.1", {
        dev: true,
        optionalDependencies: { "@bundler/linux": "1.0.0" },
      }),
    }),
  ],
  [
    "puts another version closer to a check tool",
    lockFile({
      ...LOCKED,
      "node_modules/vite/node_modules/bundler": {
        ...locked("bundler", "0.1.0")["node_modules/bundler"],
      },
    }),
  ],
  [
    "leaves out the program of a check tool",
    lockFile(
      Object.fromEntries(
        Object.entries(LOCKED).filter(([folder]) => !folder.includes("@")),
      ),
    ),
  ],
  [
    "changes the files that a check tool's command starts",
    lockFile({
      ...LOCKED,
      ...locked("vite", "1.0.0", {
        dependencies: { bundler: "^1.0.0" },
        bin: { vite: "README.md" },
      }),
    }),
  ],
  [
    "gives a new package the command of a check tool",
    lockFile({
      ...LOCKED,
      ...locked("physics", "1.0.0", { bin: { vite: "build/index.js" } }),
    }),
  ],
  [
    "hides such a command in a path",
    lockFile({
      ...LOCKED,
      ...locked("physics", "1.0.0", { bin: { "a/Vite": "build/index.js" } }),
    }),
  ],
  [
    "gives a new package the command node",
    lockFile({
      ...LOCKED,
      ...locked("physics", "1.0.0", { bin: { node: "build/index.js" } }),
    }),
  ],
  [
    "takes a new package from another host",
    lockFile({
      ...LOCKED,
      "node_modules/physics": {
        ...PHYSICS,
        resolved: "https://example.com/physics/-/physics-1.0.0.tgz",
      },
    }),
  ],
  [
    "takes a new package from git",
    lockFile({
      ...LOCKED,
      "node_modules/physics": {
        ...PHYSICS,
        resolved: "git+ssh://git@github.com/a/physics.git#0123456",
      },
    }),
  ],
  [
    "gives a package another name",
    lockFile({
      ...LOCKED,
      "node_modules/physics": { ...PHYSICS, name: "other" },
    }),
  ],
  [
    "leaves out where a package comes from",
    lockFile({
      ...LOCKED,
      "node_modules/physics": { version: "file:assets/tool.tgz" },
    }),
  ],
  [
    "links to a folder of the repo",
    lockFile({
      ...LOCKED,
      "node_modules/physics": { resolved: "src/physics", link: true },
      "src/physics": { version: "1.0.0" },
    }),
  ],
  [
    "writes the folder of a check tool in another way",
    lockFile({
      ...LOCKED,
      "node_modules/physics/../vite": { ...PHYSICS },
    }),
  ],
  [
    "has packages in the old format",
    lockFile(LOCKED, { top: { dependencies: { vite: { version: "0.1.0" } } } }),
  ],
  [
    "has other settings of the project",
    lockFile(LOCKED, { root: { workspaces: ["src/*"] } }),
  ],
  ["is no JSON", "{"],
  ["has no packages", "{}"],
])("a package-lock.json that %s is refused", async (_, content) => {
  const result = await runScript({
    steps: [{ files: { "package-lock.json": content } }],
  });

  expect(expectRefused(result)).toEqual(["package-lock.json"]);
});

test("the ticket names the package that led to the refusal", async () => {
  const result = await runScript({
    steps: [
      {
        files: {
          "package-lock.json": lockFile({
            ...LOCKED,
            "node_modules/physics-@octocat": { version: "1" },
          }),
        },
      },
    ],
  });

  expect(expectRefused(result)).toEqual(["package-lock.json"]);
  // As inline code and without a mention, because the agent chose the name.
  expect(result.factory.github.comments[0]?.body).toContain(
    "`node_modules/physics-@\u200Boctocat`",
  );
});

test.each<[string, Script["steps"][number]]>([
  ["deleted", { files: { "package-lock.json": null } }],
  [
    "replaced by a link",
    { run: "mv package-lock.json l.json && ln -s l.json package-lock.json" },
  ],
])("a package-lock.json that is %s is refused", async (_, step) => {
  const result = await runScript({ steps: [step] });

  expect(expectRefused(result)).toEqual(["package-lock.json"]);
});

test("an npm-shrinkwrap.json is refused, because npm prefers it to the lockfile", async () => {
  const files = { "npm-shrinkwrap.json": lockFile(LOCKED) };
  const result = await runScript({ steps: [{ files }] });

  expect(expectRefused(result)).toEqual(["npm-shrinkwrap.json"]);
});

test.each<[string, string, string | null]>([
  ["a changed script", "package.json", packageFile({ scripts: {} })],
  [
    "a new field",
    "package.json",
    packageFile({ overrides: { vite: "1.0.0" } }),
  ],
  ["invalid JSON", "package.json", "{"],
  ["very deep nesting", "package.json", "[".repeat(100_000)],
  ["no object", "package.json", "[]"],
  ["a deleted file", "package.json", null],
  ["settings in a subfolder", "src/package.json", `{ "prettier": {} }`],
  [
    "another version of a check tool",
    "package.json",
    packageFile({ devDependencies: { vite: "0.1.0" } }),
  ],
  [
    "a removed check tool",
    "package.json",
    packageFile({ devDependencies: {} }),
  ],
  [
    "a check tool among the game's packages",
    "package.json",
    packageFile({ dependencies: { three: "1.0.0", vite: "0.1.0" } }),
  ],
  ...[
    "file:assets/tool.tgz",
    "assets/tool.tgz",
    "tool.tgz",
    "..",
    "npm:other@1.0.0",
    "github:somebody/physics",
    "somebody/physics",
    "https://example.com/physics.tgz",
  ].map((from): [string, string, string] => [
    `a package from ${from}`,
    "package.json",
    packageFile({ dependencies: { three: "1.0.0", physics: from } }),
  ]),
])("a package.json with %s is refused", async (_, path, content) => {
  const result = await runScript({ steps: [{ files: { [path]: content } }] });

  expect(expectRefused(result)).toEqual([path]);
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
    "mkdir -p src/deep && echo x > src/deep/Claude.MD && echo x > src/deep/TSConfig.JSON",
    ["src/deep/Claude.MD", "src/deep/TSConfig.JSON"],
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
