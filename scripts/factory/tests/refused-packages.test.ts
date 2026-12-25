import { expect, test } from "vitest";
import type { Script } from "../agents/fake/scenarios/scripted.ts";
import { registryUrl } from "./support/packages.ts";
import {
  PACKAGE,
  packageFile,
  locked,
  LOCKED,
  lockFile,
  runScript,
  expectRefused,
  expectAccepted,
} from "./support/refusals.ts";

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
