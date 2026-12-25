// Stage 1: turns the label event into files for the agent. Needs only read access to GitHub.
import { mkdirSync, writeFileSync } from "node:fs";
import { readLabelEvent, requireEnv } from "./actions.ts";
import { createGit } from "./git.ts";
import { runFiles, writeJson, type Run } from "./run-files.ts";

const files = runFiles();
const { issue } = readLabelEvent();
const checkout = requireEnv("GITHUB_WORKSPACE");
const startCommit = createGit(checkout)("rev-parse", "HEAD");

mkdirSync(files.input, { recursive: true });
mkdirSync(files.output);
writeFileSync(files.ticket, `# ${issue.title}\n\n${issue.body ?? ""}\n`);

// A clone has its own configuration, so credentials stored in the checkout's do not get into it.
createGit(files.agentDir)(
  "clone",
  "--quiet",
  "--no-local",
  "--no-checkout",
  "--template=",
  checkout,
  files.repo,
);
const git = createGit(files.repo);
git("remote", "remove", "origin");
git("config", "user.name", "k-bot factory");
git("config", "user.email", "factory@k-bot.invalid");
git("checkout", "--quiet", "-B", `factory/${issue.number}`, startCommit);

const run: Run = { ticket: issue.number, startCommit };
writeJson(files.run, run);
console.log(`Prepared ticket #${issue.number} from commit ${startCommit}.`);
