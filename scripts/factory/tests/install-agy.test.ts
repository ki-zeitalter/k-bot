// The script that installs `agy` in the factory image, run with a fake download.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";

const FACTORY = fileURLToPath(
  new URL("../../../.devcontainer/factory/", import.meta.url),
);
const X64 = "agy_cli_linux_x64.tar.gz";
const ARM64 = "agy_cli_linux_arm64.tar.gz";

function script(file: string, body: string): void {
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
}

/** Installs an archive with a fake `agy`. `checksums` gets the archive's real checksum. */
function install(architecture: string, checksums: (sha256: string) => string) {
  const dir = mkdtempSync(join(tmpdir(), "factory-agy-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin");
  mkdirSync(bin);

  script(join(dir, "antigravity"), "echo fake agy");
  const archive = join(dir, "archive.tar.gz");
  spawnSync("tar", ["-czf", archive, "-C", dir, "antigravity"]);
  const sha256 = createHash("sha256")
    .update(readFileSync(archive))
    .digest("hex");

  copyFileSync(join(FACTORY, "install-agy.sh"), join(dir, "install-agy.sh"));
  writeFileSync(join(dir, "agy-checksums"), checksums(sha256));
  script(join(bin, "dpkg"), `echo ${architecture}`);
  // Copies the archive to the file after `-o`.
  script(
    join(bin, "curl"),
    `echo "$@" > ${dir}/curl.log
while [[ "$1" != -o ]]; do shift; done
cp ${archive} "$2"`,
  );
  const target = join(dir, "opt");
  const { status } = spawnSync(
    "bash",
    [join(dir, "install-agy.sh"), "9.8.7", target],
    { encoding: "utf8", env: { PATH: `${bin}:${process.env["PATH"]}` } },
  );
  const log = join(dir, "curl.log");
  return {
    status,
    download: existsSync(log) ? readFileSync(log, "utf8") : "",
    /** What the installed program prints. */
    output: spawnSync(join(target, "antigravity"), { encoding: "utf8" }).stdout,
  };
}

test.each([
  ["amd64", X64],
  ["arm64", ARM64],
])("on %s, the pinned version of %s is installed", (architecture, file) => {
  const { status, download, output } = install(
    architecture,
    (sha256) => `${sha256}  ${file}\n`,
  );

  expect(status).toBe(0);
  expect(download).toContain(`/9.8.7/${file}`);
  expect(output).toBe("fake agy\n");
});

test.each<[string, string, (sha256: string) => string]>([
  ["is wrong", "amd64", () => `${"0".repeat(64)}  ${X64}\n`],
  ["is missing", "amd64", () => ""],
  ["is that of another file", "amd64", (sha256) => `${sha256}  ${ARM64}\n`],
  ["is for an unknown processor", "riscv64", (sha256) => `${sha256}  ${X64}\n`],
])("nothing is installed if the checksum %s", (_name, processor, checksums) => {
  const { status, output } = install(processor, checksums);

  expect(status).not.toBe(0);
  expect(output).toBeFalsy();
});

test("a checksum is stored for each processor the image supports", () => {
  const lines = readFileSync(join(FACTORY, "agy-checksums"), "utf8")
    .trim()
    .split("\n");

  expect(lines).toEqual([
    expect.stringMatching(new RegExp(`^[0-9a-f]{64}  ${ARM64}$`)),
    expect.stringMatching(new RegExp(`^[0-9a-f]{64}  ${X64}$`)),
  ]);
});
