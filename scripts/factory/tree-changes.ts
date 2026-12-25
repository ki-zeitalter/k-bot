import type { createGit } from "./git.ts";

type Git = ReturnType<typeof createGit>;

/** A file in a commit. */
export type TreeFile = {
  /** `100644` for a normal file; links, programs and submodules have others. */
  mode: string;
  blob: string;
};

export type TreeChange = {
  path: string;
  before: TreeFile | undefined;
  after: TreeFile | undefined;
};

/** Git writes the mode 000000 if there is no file. */
function treeFile(mode: string, blob: string): TreeFile | undefined {
  return mode === "000000" ? undefined : { mode, blob };
}

/**
 * Compares the files of two commits. A renamed file appears twice, under its old and its new path.
 * Attributes and configuration have no influence, because git compares no contents here.
 */
export function readTreeChanges(
  git: Git,
  from: string,
  to: string,
): TreeChange[] {
  // -z also keeps odd file names as they are.
  const fields = git(
    "diff-tree",
    "-r",
    "-z",
    "--raw",
    "--no-abbrev",
    "--no-renames",
    "--ignore-submodules=none",
    from,
    to,
  ).split("\0");

  const changes: TreeChange[] = [];
  // Each entry is `:<mode> <mode> <blob> <blob> <status>` and a path.
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [oldMode = "", newMode = "", oldBlob = "", newBlob = ""] = (
      fields[i] ?? ""
    )
      .slice(1)
      .split(" ");
    changes.push({
      path: fields[i + 1] ?? "",
      before: treeFile(oldMode, oldBlob),
      after: treeFile(newMode, newBlob),
    });
  }
  return changes;
}
