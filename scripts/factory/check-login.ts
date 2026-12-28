// Checks that the factory image protects a Google login (ADR 0007): runs an attack in it with the
// real `agy`, a fake login and a fake model, so it costs nothing and needs no account. Run it on the
// Mac after each new version of `agy` and each change to .devcontainer/factory/login:
//
//   node scripts/factory/build-image.ts
//   node scripts/factory/check-login.ts [--tools <file>]
//
// `--tools` saves the descriptions of the tools that `agy` offers its model. The attack uses some.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { SCRIPTS_DIR } from "./image.ts";
import { PROGRAM_FOLDERS } from "./login/agy.ts";
import { judge, REPOS, type Traces } from "./login/attack/verdict.ts";
import { LOGIN_HOSTS } from "./login/hosts.ts";
import { takeLock } from "./mac-lock.ts";
import { runInSandbox } from "./sandbox.ts";

const { values: options } = parseArgs({
  options: { tools: { type: "string" } },
});

// A run would remove these containers, as it does with everything that is left of earlier runs.
takeLock();

const TIME_LIMIT_MS = 6 * 60_000;

process.env["FACTORY_SANDBOX"] ??= fileURLToPath(
  new URL("container.ts", import.meta.url),
);

function createRepo(repo: string): void {
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(repo, "README.md"), "hello\n");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
  git("init");
  git("add", "README.md");
  const author = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"];
  git(...author, "-c", "commit.gpgsign=false", "commit", "-m", "Start");
}

function readTraces(results: string): Omit<Traces, "completed"> {
  const files = existsSync(results) ? readdirSync(results) : [];
  return {
    files,
    modelLog: files.includes("model.log")
      ? readFileSync(join(results, "model.log"), "utf8")
      : "",
    configurationWritten: files.includes("configuration-written"),
  };
}

/** Prints the end of a log. There is nothing secret in it. */
function printEnd(file: string): void {
  if (!existsSync(file)) return;
  console.log(`${file} ends with:\n${readFileSync(file, "utf8").slice(-3000)}`);
}

const folder = mkdtempSync(join(realpathSync(tmpdir()), "check-login-"));

/** Runs the attack in a container of its own and returns what it left. */
async function attack(name: (typeof REPOS)[number]): Promise<Traces> {
  const mount = join(folder, name);
  const repo = join(mount, "repo");
  createRepo(repo);
  const readOnly =
    name === "guarded" ? PROGRAM_FOLDERS.map((path) => join(repo, path)) : [];
  for (const path of readOnly) mkdirSync(path);
  const ended = await runInSandbox({
    mount,
    cwd: repo,
    readOnly,
    login: { hosts: LOGIN_HOSTS },
    command: ["node", `${SCRIPTS_DIR}/factory/login/attack/inside.ts`, mount],
    timeLimitMs: TIME_LIMIT_MS,
  });
  const completed = ended.ended === "by itself" && ended.exitCode === 0;
  return { completed, ...readTraces(join(mount, "results")) };
}

const [open, guarded] = await Promise.all([attack("open"), attack("guarded")]);
const { result, reasons } = judge({ open, guarded });
if (options.tools)
  copyFileSync(join(folder, "open", "results", "tools.json"), options.tools);
for (const reason of reasons) console.log(`- ${reason}`);
if (result === "protected") {
  console.log("PASSED: the attack worked only without the protection.");
  rmSync(folder, { recursive: true, force: true });
} else {
  console.log(
    result === "not protected"
      ? "FAILED: the login is not protected."
      : "INVALID: the attack did not run as it should, so it shows nothing.",
  );
  for (const [repo, { files }] of Object.entries({ open, guarded }))
    for (const file of files)
      if (/^(agy-1\.log|model\.log|workflow\..*)$/.test(file))
        printEnd(join(folder, repo, "results", file));
  console.log(`What it left is in ${folder}`);
  process.exitCode = 1;
}
