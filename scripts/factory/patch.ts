import type { createGit } from "./git.ts";

/**
 * Writes the commits to a file that `git am` applies one by one. Merges do not fit into that format,
 * so with one among the commits, the file holds only their overall result, for `git apply`.
 */
export function writePatch(
  git: ReturnType<typeof createGit>,
  start: string,
  end: string,
  file: string,
): void {
  const merges = git("rev-list", "--merges", "--count", end, `^${start}`);
  const command =
    merges === "0"
      ? ["format-patch", "--no-signature", `${start}..${end}`]
      : ["diff-tree", "-r", "--patch", start, end];
  git(
    ...command.slice(0, 1),
    "--binary",
    "--full-index",
    "--no-ext-diff",
    "--no-textconv",
    `--output=${file}`,
    ...command.slice(1),
  );
}
