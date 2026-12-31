// Decides for the required checks whether the factory tests (`npm run check:factory`) have to run:
//
//   node scripts/factory/needs-factory-tests.ts <base> <head>
//
// On a PR, only if a file differs between the two commits that these tests can depend on. Otherwise
// always, so that `main` also shows what changes outside the repo, such as the runner's image. If
// it cannot decide, it fails, and so do the checks.
import { requireEnv, setOutput } from "./actions.ts";
import { createGit } from "./git.ts";
import { forLog } from "./log.ts";
import { affectsFactoryTests } from "./refused-changes.ts";
import { readTreeChanges } from "./tree-changes.ts";

function main([base, head, ...others]: string[]): void {
  if (!base || !head || others.length > 0)
    throw new Error("Usage: needs-factory-tests.ts <base> <head>");
  if (requireEnv("GITHUB_EVENT_NAME") !== "pull_request") {
    console.log("Running the factory tests: this is not a pull request.");
    setOutput("needed", "true");
    return;
  }

  const paths = readTreeChanges(createGit(process.cwd()), base, head)
    .map(({ path }) => path)
    .filter(affectsFactoryTests);
  if (paths.length > 0) {
    console.log("Running the factory tests, because these files changed:");
    // As JSON, because names may contain line breaks.
    for (const path of paths) console.log(forLog(JSON.stringify(path)));
  } else {
    console.log(
      "Skipping the factory tests: the pull request changes no file they depend on. scripts/factory/refused-changes.ts lists these files.",
    );
  }
  setOutput("needed", String(paths.length > 0));
}

main(process.argv.slice(2));
