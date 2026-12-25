import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test as baseTest } from "vitest";

const GATE = fileURLToPath(new URL("../repowise-gate.ts", import.meta.url));
const PINNED = readFileSync(
  new URL("../repowise-version", import.meta.url),
  "utf8",
).trim();
const HAS_REPOWISE = spawnSync("repowise", ["--version"]).status === 0;

/** A git repository of its own for each test, with one commit on `main` and the branch `change`. */
function createRepository() {
  const directory = mkdtempSync(join(tmpdir(), "repowise-gate-test-"));
  const repo = join(directory, "repo");
  mkdirSync(repo);

  function git(...args: string[]) {
    const identity = [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@localhost",
    ];
    execFileSync("git", [...identity, ...args], { cwd: repo });
  }

  /** Commits these files; `null` deletes one. */
  function commit(files: Record<string, string | null>) {
    for (const [path, content] of Object.entries(files)) {
      const file = join(repo, path);
      mkdirSync(dirname(file), { recursive: true });
      if (content === null) rmSync(file);
      else writeFileSync(file, content);
    }
    git("add", "--all", "--force");
    git("commit", "--quiet", "--message", "Test commit");
  }

  async function gate(
    args = ["main", "change"],
    { cwd = repo, path = "" } = {},
  ) {
    const child = spawn(process.execPath, [GATE, ...args], {
      cwd,
      env: { ...process.env, PATH: path + (process.env["PATH"] ?? "") },
    });
    let output = "";
    child.stdout.on("data", (data) => (output += String(data)));
    child.stderr.on("data", (data) => (output += String(data)));
    await once(child, "close");
    return { status: child.exitCode, output };
  }

  git("init", "--quiet", "--initial-branch=main");
  commit({ "src/a.ts": "export const a = 1;\n" });
  git("switch", "--quiet", "--create", "change");
  return { directory, git, commit, gate };
}

const test = baseTest.extend<{ repo: ReturnType<typeof createRepository> }>({
  repo: async ({ onTestFinished }, use) => {
    const repo = createRepository();
    onTestFinished(() => {
      rmSync(repo.directory, { recursive: true, force: true });
    });
    await use(repo);
  },
});

/** Nested 9 deep; Repowise rates 5 and above as `high`. */
const COMPLEX = `export function tangled(n: number) {
  let result = 0;
${"  if (n > result) { result += 1;\n".repeat(9)}${"}".repeat(9)}
  return result;
}
`;

// Put together here, so that the gate does not find it in this file.
const SECRET = ["AKIA", "Z7QX4MNB2WLK7RTD"].join("");
const WITH_SECRET = `export const key = "${SECRET}";\n`;

// Without Repowise these tests are skipped on a developer's machine, but never in CI.
describe.skipIf(!HAS_REPOWISE && !process.env["CI"])(
  "a change that Repowise can judge",
  { concurrent: true, timeout: 60_000 },
  () => {
    test("passes without findings", async ({ repo }) => {
      repo.commit({ "src/a.ts": "export const a = 2;\n" });
      expect(await repo.gate()).toMatchObject({ status: 0 });
    });

    test("fails when it adds a complex function, and says where", async ({
      repo,
    }) => {
      repo.commit({ "src/b.ts": COMPLEX });
      const { status, output } = await repo.gate();
      expect(status).toBe(1);
      expect(output).toContain("src/b.ts");
      expect(output).toContain("tangled");
    });

    test("passes when the complex function was there before", async ({
      repo,
    }) => {
      repo.git("switch", "--quiet", "main");
      repo.commit({ "src/b.ts": COMPLEX });
      repo.git("switch", "--quiet", "--create", "later");
      repo.commit({ "src/a.ts": "export const a = 2;\n" });
      expect(await repo.gate(["main", "later"])).toMatchObject({ status: 0 });
    });

    test("fails when it adds a secret, without printing it", async ({
      repo,
    }) => {
      repo.commit({ "src/a.ts": WITH_SECRET });
      const { status, output } = await repo.gate();
      expect(status).toBe(1);
      expect(output).toContain("src/a.ts:1");
      expect(output).not.toContain(SECRET);
    });

    test("fails when a later commit of the change deletes the secret again", async ({
      repo,
    }) => {
      repo.commit({ "src/a.ts": WITH_SECRET });
      repo.commit({ "src/a.ts": "export const a = 1;\n" });
      expect(await repo.gate()).toMatchObject({ status: 1 });
    });

    test.for<[string, Record<string, string | null>]>([
      ["documentation only", { "docs/a.md": "# A\n" }],
      [
        "configuration only",
        { "a.json": "{}\n", "b.yml": "b: 1\n", ".npmrc": "save-exact=true\n" },
      ],
      [
        "code next to files Repowise does not analyse",
        {
          "src/a.ts": "export const a = 2;\n",
          ".gitignore": "dist/\n",
          "index.html": "<!doctype html>\n<title>A</title>\n",
          "a.md": "# A\n",
          "a.json": "{}\n",
          "shader.glsl": "void main() {}\n",
          "image.png": "\u0000\u0001",
        },
      ],
      ["a deleted file", { "src/a.ts": null }],
    ])("passes with %s", async ([, files], { repo }) => {
      repo.commit(files);
      expect(await repo.gate()).toMatchObject({ status: 0 });
    });

    test.for([
      ["src/b.ts", "// @generated\n"],
      ["src/b.ts", "// DO NOT EDIT\n"],
      ["vendor/b.ts", ""],
    ] as const)(
      "fails on code it leaves out only if asked to: %s %j",
      async ([path, header], { repo }) => {
        repo.commit({ [path]: header + COMPLEX, "docs/a.md": "# A\n" });
        expect(await repo.gate()).toMatchObject({ status: 0 });

        const strict = ["main", "change", "--no-left-out-code"];
        const { status, output } = await repo.gate(strict);
        expect(status).toBe(1);
        expect(output).toContain(path);
        expect(output).not.toContain("docs/a.md");
      },
    );

    test("ignores Repowise settings in the checked out files", async ({
      repo,
    }) => {
      repo.commit({
        "src/a.ts": WITH_SECRET,
        "src/b.ts": COMPLEX,
        ".gitattributes": "src/** linguist-vendored linguist-generated\n",
        ".repowise/config.yaml":
          "security:\n  ignore_kinds: [aws_access_key, hardcoded_secret]\n",
      });
      const { status, output } = await repo.gate();
      expect(status).toBe(1);
      expect(output).toContain("src/a.ts:1");
      expect(output).toContain("src/b.ts");
    });

    test("is compared with where it branched off, not with a newer main", async ({
      repo,
    }) => {
      repo.commit({ "src/a.ts": "export const a = 2;\n" });
      repo.git("switch", "--quiet", "main");
      repo.commit({ "src/b.ts": COMPLEX });
      expect(await repo.gate()).toMatchObject({ status: 0 });
      // The other way round: the push that brought the function to main.
      expect(await repo.gate(["main~1", "main"])).toMatchObject({ status: 1 });
    });

    test("cannot be evaluated if one of several code files was not analysed", async ({
      repo,
    }) => {
      repo.commit({
        "src/a.ts": "export const a = 2;\n",
        "src/large.ts": "export const x = 1;\n".repeat(80_000),
      });
      const { status, output } = await repo.gate();
      expect(status).toBe(2);
      expect(output).toContain("src/large.ts");
    });
  },
);

function installFakeRepowise(directory: string, script: string) {
  const bin = join(directory, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "repowise"), `#!/bin/sh\n${script}\n`, {
    mode: 0o755,
  });
  return bin + delimiter;
}

describe("cannot be evaluated", { concurrent: true, timeout: 60_000 }, () => {
  test.for<[string, string[]]>([
    ["without base and head", []],
    ["with an unknown base", ["0".repeat(40), "change"]],
    ["with an empty base", ["", "change"]],
    ["with an option as base", ["--all", "change"]],
  ])("%s", async ([, args], { repo }) => {
    expect(await repo.gate(args)).toMatchObject({ status: 2 });
  });

  test("in a shallow clone", async ({ repo }) => {
    repo.commit({ "src/a.ts": "export const a = 2;\n" });
    repo.git(
      "clone",
      "--quiet",
      "--depth=1",
      "file://" + join(repo.directory, "repo"),
      "../shallow",
    );
    const result = await repo.gate(["HEAD", "HEAD"], {
      cwd: join(repo.directory, "shallow"),
    });
    expect(result.status).toBe(2);
    expect(result.output).toContain("history");
  });

  test("with another Repowise version", async ({ repo }) => {
    const path = installFakeRepowise(
      repo.directory,
      'echo "repowise, version 0.1.0"',
    );
    const { status, output } = await repo.gate(undefined, { path });
    expect(status).toBe(2);
    expect(output).toContain("0.1.0");
  });

  test("when Repowise passes without a readable result", async ({ repo }) => {
    const path = installFakeRepowise(
      repo.directory,
      `if [ "$1" = --version ]; then echo "repowise, version ${PINNED}"; fi`,
    );
    expect(await repo.gate(undefined, { path })).toMatchObject({ status: 2 });
  });
});
