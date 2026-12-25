import type { createGit } from "./git.ts";
import type { Run } from "./run-files.ts";

/**
 * Imports the agent's commits from a git bundle into a branch of a repo the agent had no access to.
 * Throws if they do not continue from the commit the agent was given.
 */
export function importCommits(
  git: ReturnType<typeof createGit>,
  run: Run,
  bundle: string,
  branch: string,
): void {
  try {
    git("fetch", "--quiet", "--no-tags", bundle, `+HEAD:refs/heads/${branch}`);
    git("merge-base", "--is-ancestor", run.startCommit, `refs/heads/${branch}`);
  } catch (error) {
    throw new Error(
      "The agent's commits are unusable: they do not continue from the starting commit.",
      { cause: error },
    );
  }
}
