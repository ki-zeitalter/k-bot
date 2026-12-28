// The factory's own check of an agent's commits. Agents run it while they work, and the agent stage
// runs `main`'s copy once they are done:
//
//   node scripts/factory/agent-check.ts <commit the agent started from>
//
// Judges what is committed on `HEAD` of the repo in the current folder. Exit codes: 0 passed,
// 1 refused changes or new suppressions, 2 could not evaluate. It is no part of CI, because its
// rules bind only agents.
import { createGit } from "./git.ts";
import { findRefusedChanges } from "./refused-changes.ts";
import { findNewSuppressions } from "./suppressions.ts";

function main([start, ...others]: string[]): number {
  if (!start || others.length > 0)
    throw new Error("Usage: agent-check.ts <starting commit>");
  const git = createGit(process.cwd(), undefined, { ofAnyOwner: true });
  const startCommit = git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${start}^{commit}`,
  );

  const refused = findRefusedChanges(git, startCommit, "HEAD");
  const suppressions = findNewSuppressions(git, startCommit);
  if (refused.length > 0) {
    console.log(
      "Refused: only humans may change these files. Reverting is not enough, the change must not be in any commit:",
    );
    // As JSON, because names may contain line breaks.
    for (const { path, reason, subject } of refused)
      console.log(
        `- ${JSON.stringify(path)}: ${reason}${subject ? ` (${JSON.stringify(subject)})` : ""}`,
      );
  }
  if (suppressions.length > 0) {
    console.log("New suppressions: fix the finding instead of hiding it:");
    for (const { path, what, line } of suppressions)
      console.log(
        `- ${JSON.stringify(path)}: ${what}${line && `: ${JSON.stringify(line.slice(0, 200))}`}`,
      );
  }
  if (refused.length + suppressions.length > 0) return 1;
  console.log("No refused changes and no new suppressions.");
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error("Could not evaluate the change:", error);
  process.exitCode = 2;
}
