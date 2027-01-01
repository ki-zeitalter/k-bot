// The boundary of the Simulation (ADR 0009), tested by linting files that try to cross it.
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
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

interface Finding {
  readonly filename: string;
  readonly message: string;
  /** Where Oxlint's own rules put the message from our settings. */
  readonly help?: string;
}

/** Lints files, named by their path from the folder of the Simulation. */
function findings(files: Record<string, string>): Finding[] {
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
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), content);
  }

  const { stdout, stderr } = spawnSync(
    process.execPath,
    [join(ROOT, "node_modules/oxlint/bin/oxlint"), "--format", "json", "src"],
    { cwd: project, encoding: "utf8" },
  );
  try {
    const report: { diagnostics: Finding[] } = JSON.parse(stdout);
    return report.diagnostics;
  } catch {
    throw new Error(
      `Oxlint gave no report: ${(stdout + stderr).slice(0, 2000)}`,
    );
  }
}

/** Returns the names of the files with a finding, without their folders. */
function lint(files: Record<string, string>): string[] {
  const names = findings(files).map(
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
      "clock.ts": "export const a = Date.now();\n",
      "clock-created.ts": "export const a = new Date();\n",
      "clock-renamed.ts":
        "const Clock = Date;\nexport const a = Clock.now();\n",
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
      "random.ts": "export const a = Math.random();\n",
      "random-by-string.ts": 'export const a = Math["random"]();\n',
      "random-by-template.ts": "export const a = Math[`random`]();\n",
      "random-by-variable.ts":
        'export const a = (key: "sin" | "random") => Math[key];\n',
      "random-destructured.ts":
        "const { random } = Math;\nexport const a = random();\n",
      "random-passed-on.ts": "export const a = Math.random;\n",
      "random-renamed.ts":
        "const Numbers = Math;\nexport const a = Numbers.random();\n",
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

test(
  "random numbers and time come only from the Simulation",
  { timeout: 30_000 },
  () => {
    const messages = findings({
      "random.ts": "export const a = Math.random();\n",
      "time.ts": "export const a = Date.now();\n",
    }).map(({ message, help }) => `${message} ${help ?? ""}`);

    expect(messages.toSorted()).toEqual([
      expect.stringMatching(
        /Math\.random.*random numbers come only from the Simulation.*ADR 0009/,
      ),
      expect.stringMatching(
        /Date.*time comes only from the Simulation.*ADR 0009/,
      ),
    ]);
  },
);

test(
  "the rest of Math is allowed in the Simulation, and everything elsewhere",
  { timeout: 30_000 },
  () => {
    expect(
      lint({
        "math.ts": "export const a = Math.sin(Math.PI) + Math.max(1, 2);\n",
        "../rendering/random-and-time.ts":
          "export const a = Math.random() + Date.now();\n",
      }),
    ).toEqual([]);
  },
);
