// The decision of the required checks whether a change needs the factory tests, run as CI runs it.
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";

const FACTORY = fileURLToPath(new URL("..", import.meta.url));

function createFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "needs-factory-tests-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/** Decides about a commit that adds these files. */
function decide(
  paths: string[],
  { event = "pull_request", factory = FACTORY, base = "HEAD^1" } = {},
) {
  const folder = createFolder();
  const repo = join(folder, "repo");
  const output = join(folder, "output");
  writeFileSync(output, "");
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo });
  git("init", "--quiet");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", "/dev/null");
  git("commit", "--quiet", "--allow-empty", "--message=Start");
  for (const path of paths) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), "changed\n");
  }
  git("add", "--all", "--force");
  git("commit", "--quiet", "--allow-empty", "--message=Change");

  const { status, stdout } = spawnSync(
    process.execPath,
    [join(factory, "needs-factory-tests.ts"), base, "HEAD"],
    {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: output },
    },
  );
  return { status, log: stdout, output: readFileSync(output, "utf8") };
}

test("a PR that changes only the app or the docs skips them, and the log says why", () => {
  const { status, log, output } = decide([
    "docs/adr/0013-new.md",
    "src/main.ts",
    "tests/simulation.test.ts",
    "assets/crate/asset.json",
  ]);

  expect(status).toBe(0);
  expect(output).toBe("needed=false\n");
  expect(log).toContain("Skipping the factory tests");
  expect(log).toContain("scripts/factory/refused-changes.ts");
});

test.each([
  "scripts/factory/publish.ts",
  "scripts/tests/fal-stand-in.ts",
  "scripts/assets/check.ts",
  ".devcontainer/Dockerfile",
  ".github/workflows/checks.yml",
  "vite.config.ts",
  "src/simulation/tsconfig.json",
  "package.json",
  "package-lock.json",
])("a PR that changes %s runs them, and the log names the file", (path) => {
  const { status, log, output } = decide(["docs/a.md", path]);

  expect(status).toBe(0);
  expect(output).toBe("needed=true\n");
  expect(log).toContain(path);
  expect(log).not.toContain("docs/a.md");
});

test("a push to main runs them, whatever it changes", () => {
  const { status, output } = decide(["docs/a.md"], { event: "push" });

  expect(status).toBe(0);
  expect(output).toBe("needed=true\n");
});

test("a path that is newly protected runs them, too", () => {
  const factory = join(createFolder(), "factory");
  cpSync(FACTORY, factory, { recursive: true });
  const rules = join(factory, "refused-changes.ts");
  const before = readFileSync(rules, "utf8");
  const after = before.replace(
    "const PROTECTED_PATHS = [",
    '$& "docs/newly-protected",',
  );
  expect(after).not.toBe(before);

  const path = "docs/newly-protected/a.md";
  expect(decide([path], { factory }).output).toBe("needed=false\n");
  writeFileSync(rules, after);
  expect(decide([path], { factory }).output).toBe("needed=true\n");
});

test("if the commits cannot be compared, the step fails instead of skipping them", () => {
  const { status, output } = decide(["docs/a.md"], { base: "HEAD^5" });

  expect(status).not.toBe(0);
  expect(output).toBe("");
});
