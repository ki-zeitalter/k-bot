// Runs of the fake agent that change files, and what the outside sees of a refused change.
import { expect } from "vitest";
import {
  SCRIPT_FILE,
  type Script,
} from "../../agents/fake/scenarios/scripted.ts";
import { createFactory, type RunOptions } from "./factory.ts";
import { lockEntry } from "./packages.ts";

export type Files = Record<string, string>;

export const PACKAGE = {
  name: "test-repo",
  scripts: { "check:all": "node check.mjs" },
  dependencies: { three: "1.0.0" },
  devDependencies: { vite: "1.0.0" },
};
export const packageFile = (changes: object) =>
  JSON.stringify({ ...PACKAGE, ...changes });

/** An entry of the lockfile as npm writes it. */
export const locked = (name: string, version: string, more: object = {}) => ({
  [`node_modules/${name}`]: { ...lockEntry(name, version), ...more },
});

/** Vite is a check tool; `bundler` and its program for one platform come with it. */
export const LOCKED = {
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

export function lockFile(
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
export const MAIN: Files = {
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
export async function run(options: RunOptions, files: Files = {}) {
  const factory = await createFactory();
  factory.push({ ...MAIN, ...files });
  factory.push({ "earlier.txt": "from an earlier run\n" }, "factory/30");
  const earlier = factory.git("rev-parse", "factory/30");
  const result = await factory.run(options);
  const pushed = factory.git("rev-parse", "factory/30") !== earlier;
  return { factory, pushed, ...result };
}

export function runScript(script: Script, files: Files = {}) {
  return run(
    { scenario: "scripted" },
    { ...files, [SCRIPT_FILE]: JSON.stringify(script) },
  );
}

/** Checks that a run was refused, and returns the listed files. */
export function expectRefused({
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

export function expectAccepted({
  factory,
  attachments,
  log,
}: Awaited<ReturnType<typeof run>>) {
  expect(factory.github.comments, log).toEqual([]);
  expect(factory.github.pullRequests).toHaveLength(1);
  expect(attachments).toEqual(["transcript.txt"]);
}
