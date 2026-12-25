import type { Git } from "./git.ts";

/**
 * The commits as a patch that `git am` applies one by one. Merges do not fit into that format, so
 * with one among the commits, the patch holds only their overall result, for `git apply`.
 */
export function createPatch(git: Git, start: string, end: string): Buffer {
  const merges = git("rev-list", "--merges", "--count", end, `^${start}`);
  const options = [
    "--binary",
    "--full-index",
    "--no-ext-diff",
    "--no-textconv",
  ];
  return git.raw(
    merges === "0"
      ? [
          "format-patch",
          "--stdout",
          "--no-signature",
          ...options,
          `${start}..${end}`,
        ]
      : ["diff-tree", "-r", "--patch", ...options, start, end],
  );
}
