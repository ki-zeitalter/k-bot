// What the agent's commits changed about tests, packages and assets, read from the commits themselves and
// not from the agent's report. Everything read here is the agent's input: names and contents may be
// malformed on purpose.
import type { Git } from "./git.ts";
import { readPackageChanges, type PackageChanges } from "./package-changes.ts";
import { readTreeChanges } from "./tree-changes.ts";

export type TestChange =
  | { kind: "deleted" | "changed"; path: string }
  | {
      kind: "moved";
      path: string;
      to: string;
      changed: boolean;
      /** Whether it was run as a test before, but is not at its new place. */
      disabled: boolean;
    };

export type CommitChanges = {
  /** Tests that existed before, and files that support them. */
  tests: TestChange[];
  packages: PackageChanges;
  /** The names of new and changed assets. */
  assets: string[];
};

/**
 * Everything in the test folders, because a changed helper can weaken tests too, and tests next to
 * the scripts they cover. Matches the locations in `vite.config.ts` and `playwright.config.ts`.
 */
export function isTestFile(path: string): boolean {
  return (
    /^(tests|e2e)\//.test(path) ||
    /^scripts\/(.*\/)?tests\//.test(path) ||
    /^scripts\/.*\.test\.[^/]+$/.test(path)
  );
}

/** Whether Vitest or Playwright picks up the file by its name, according to their settings. */
function runsAsTest(path: string): boolean {
  return (
    /^(tests|scripts)\/.*\.test\.ts$/.test(path) ||
    /^e2e\/.*\.(test|spec)\.[cm]?[jt]sx?$/.test(path)
  );
}

function readTestChanges(git: Git, start: string, end: string): TestChange[] {
  // Compares two commits directly. In a bare clone, attributes from the agent's files do not apply;
  // the options switch off what configuration could change.
  const fields = git(
    "diff-tree",
    "-r",
    "-z",
    "--name-status",
    "--find-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--ignore-submodules=none",
    start,
    end,
  ).split("\0");

  const changes: Record<TestChange["kind"], TestChange[]> = {
    deleted: [],
    moved: [],
    changed: [],
  };
  // Each entry is a status and a path, or two paths for a rename.
  for (let i = 0; i + 1 < fields.length;) {
    const status = fields[i++] ?? "";
    const path = fields[i++] ?? "";
    const to = status.startsWith("R") ? (fields[i++] ?? "") : undefined;
    if (status === "A" || !isTestFile(path)) continue;
    if (to !== undefined)
      changes.moved.push({
        kind: "moved",
        path,
        to,
        // Git adds how much of the content is the same, in percent.
        changed: status !== "R100",
        disabled: runsAsTest(path) && !runsAsTest(to),
      });
    else {
      const kind = status === "D" ? "deleted" : "changed";
      changes[kind].push({ kind, path });
    }
  }
  return [...changes.deleted, ...changes.moved, ...changes.changed];
}

/** Each asset has a folder of its own in `assets/`. */
function readChangedAssets(git: Git, start: string, end: string): string[] {
  const names = readTreeChanges(git, start, end)
    .filter(({ after }) => after !== undefined)
    .map(({ path }) => /^assets\/([^/]+)\//.exec(path)?.[1])
    .filter((name) => name !== undefined);
  return [...new Set(names)];
}

/** Compares the commit the agent started from with its last one. `git` must not run in its repo. */
export function readCommitChanges(
  git: Git,
  start: string,
  end: string,
): CommitChanges {
  return {
    tests: readTestChanges(git, start, end),
    packages: readPackageChanges(git, start, end),
    assets: readChangedAssets(git, start, end),
  };
}
