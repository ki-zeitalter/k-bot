// What the agent's commits changed about tests and packages, read from the commits themselves and
// not from the agent's report. Everything read here is the agent's input: names and contents may be
// malformed on purpose.
import type { createGit } from "./git.ts";
import { readPackageChanges, type PackageChanges } from "./package-changes.ts";

type Git = ReturnType<typeof createGit>;

export type TestChange =
  | { kind: "deleted" | "changed"; path: string }
  | { kind: "moved"; path: string; to: string };

export type CommitChanges = {
  /** Tests that existed before, and files that support them. */
  tests: TestChange[];
  packages: PackageChanges;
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
    if (to !== undefined) changes.moved.push({ kind: "moved", path, to });
    else {
      const kind = status === "D" ? "deleted" : "changed";
      changes[kind].push({ kind, path });
    }
  }
  return [...changes.deleted, ...changes.moved, ...changes.changed];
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
  };
}
