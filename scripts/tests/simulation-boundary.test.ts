// The boundary of the Simulation (ADR 0002), tested by linting files that try to cross it.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Lints files as part of the Simulation and returns the names of those with a finding. */
function lint(files: Record<string, string>): string[] {
  const project = mkdtempSync(join(tmpdir(), "simulation-boundary-"));
  onTestFinished(() => rmSync(project, { recursive: true, force: true }));
  const folder = join(project, "src", "simulation");
  mkdirSync(folder, { recursive: true });
  symlinkSync(join(ROOT, "node_modules"), join(project, "node_modules"));
  for (const file of [
    ".oxlintrc.json",
    "oxlint.config.simulation.ts",
    "tsconfig.base.json",
    "src/simulation/tsconfig.json",
  ])
    copyFileSync(join(ROOT, file), join(project, file));
  for (const [name, content] of Object.entries(files))
    writeFileSync(join(folder, name), content);

  const { stdout, stderr } = spawnSync(
    process.execPath,
    [join(ROOT, "node_modules/oxlint/bin/oxlint"), "--format", "json", "src"],
    { cwd: project, encoding: "utf8" },
  );
  let report: { diagnostics: { filename: string }[] };
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error(
      `Oxlint gave no report: ${(stdout + stderr).slice(0, 2000)}`,
    );
  }
  const names = report.diagnostics.map(
    ({ filename }) => filename.split("/").at(-1) ?? "",
  );
  return [...new Set(names)].toSorted();
}

test(
  "nothing gets around the boundary of the Simulation",
  { timeout: 30_000 },
  () => {
    const files = {
      "browser-types.ts": '/// <reference lib="dom" />\nexport const a = 1;\n',
      "declared-global.ts":
        "declare const window: { a: number };\nexport const a = window.a;\n",
      "declared-types.d.ts": "export type A = number;\n",
      "dynamic-import.ts": 'export const load = () => import("three");\n',
      "dynamic-import-in-template.ts":
        "export const load = () => import(`../rendering/index.ts`);\n",
      "global-object.ts":
        "export const a = (globalThis as { window?: number }).window;\n",
      "import-type.ts": 'export type A = import("three").Vector3;\n',
      "import-up.ts": 'export { a } from "../rendering/index.ts";\n',
      "import-up-in-disguise.ts":
        'export { a } from "./../rendering/index.ts";\n',
      "import-package.ts": 'export type { Vector3 } from "three";\n',
      "script.js": "export const a = 1;\n",
      "template.tsx": "export const a = 1;\n",
    };

    expect(lint(files)).toEqual(Object.keys(files).toSorted());
  },
);

test("the Simulation may import its own files", { timeout: 30_000 }, () => {
  expect(
    lint({
      "index.ts":
        'import { a } from "./other.ts";\n\nexport const b = a;\nexport type { A } from "./other.ts";\n',
      "other.ts": "export const a = 1;\nexport type A = typeof a;\n",
    }),
  ).toEqual([]);
});
