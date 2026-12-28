// The factory's own check of an agent's commits, run by itself. The rules are in the other tests.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";
import { writeBashScript } from "./support/bash-script.ts";

const CHECK = fileURLToPath(new URL("../agent-check.ts", import.meta.url));

test("it can judge a repo that belongs to another user, as in a container on a Mac", () => {
  const folder = mkdtempSync(join(tmpdir(), "agent-check-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const repo = join(folder, "repo");
  const bin = join(folder, "bin");
  mkdirSync(bin);
  const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  execFileSync(git, ["init", "--quiet", repo]);
  const author = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"];
  const commit = ["commit", "--quiet", "--allow-empty", "-m", "Start"];
  execFileSync(git, [...author, "-c", "commit.gpgsign=false", ...commit], {
    cwd: repo,
  });
  // Git's own variable for this case.
  writeBashScript(
    join(bin, "git"),
    `export GIT_TEST_ASSUME_DIFFERENT_OWNER=1\nexec ${git} "$@"`,
  );

  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [CHECK, "HEAD"],
    {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env["PATH"]}` },
    },
  );
  expect(stderr).toBe("");
  expect(stdout).toContain("No refused changes");
  expect(status).toBe(0);
});
