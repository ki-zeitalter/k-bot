import { expect, test } from "vitest";
import { SCRIPT_FILE, type Script } from "../agents/fake/scenarios/scripted.ts";
import {
  createFactory,
  type RunOptions,
  type Factory,
} from "./support/factory.ts";
import { lockEntry } from "./support/packages.ts";

/** Runs a scenario and returns the text of its PR. */
async function pullRequestOf(
  factory: Factory,
  options: RunOptions,
): Promise<string> {
  const { log } = await factory.run(options);
  const [pullRequest] = factory.github.pullRequests;
  if (!pullRequest) throw new Error(`No PR. Log of the run:\n${log}`);
  return pullRequest.body;
}

/** The text below a heading, up to the next one. */
function section(body: string, heading: string): string | undefined {
  return body
    .split(/^#+ /m)
    .find((part) => part.startsWith(`${heading}\n`))
    ?.slice(heading.length)
    .trim();
}

test("the PR lists what the agent assumed, added, left open and suggests", async () => {
  const factory = await createFactory();
  const body = await pullRequestOf(factory, { scenario: "full-report" });

  expect(section(body, "Assumptions")).toBe(
    "- Assumed one\n  with a second line\n- Assumed two",
  );
  expect(section(body, "Test seams that were not agreed")).toBe(
    "- The added seam\n  Reason: Nothing else fits",
  );
  expect(section(body, "Open review findings")).toBe("- Left a finding open");
  expect(section(body, "Notes on glossary and ADRs")).toBe(
    "- The glossary lacks a term",
  );
  expect(body).not.toContain("The agreed seam");
  expect(body).toContain(
    "Sub-agents did the self-review, according to the agent. Its transcript shows 2 in the whole run.",
  );
});

test("the PR says so if the transcript shows none of the sub-agents the agent claims", async () => {
  const factory = await createFactory();
  const script: Script = {
    steps: [{ files: { "new.txt": "New\n" } }],
    result: { reviewedBySubAgents: true },
  };
  factory.push({ [SCRIPT_FILE]: JSON.stringify(script) });
  const body = await pullRequestOf(factory, { scenario: "scripted" });

  expect(body).toContain(
    "**The agent says that sub-agents did the self-review, but its transcript shows none.**",
  );
});

test("empty lists are left out, but not who did the self-review", async () => {
  const factory = await createFactory();
  const body = await pullRequestOf(factory, { scenario: "success" });

  expect(body.match(/^## .*$/gm)).toEqual(["## Description"]);
  expect(body).toContain("The agent reviewed its work without sub-agents.");
});

/** Long enough for git to recognise the file after a move. */
function lines(name: string): string {
  return Array.from({ length: 20 }, (_, i) => `// ${name}, line ${i}\n`).join(
    "",
  );
}

test("changed, moved and deleted tests are listed, whatever the agent claims", async () => {
  const factory = await createFactory();
  factory.push({
    "tests/changed.test.ts": "// strict\n",
    "tests/deleted.test.ts": lines("deleted"),
    "tests/renamed.test.ts": lines("renamed"),
    "tests/restored.test.ts": "// restored\n",
    "tests/weakened.test.ts": lines("weakened"),
    "tests/untouched.test.ts": "// untouched\n",
    "e2e/app.spec.ts": "// strict\n",
    "e2e/off.spec.ts": lines("off"),
    "scripts/tool/check.test.sh": "# strict\n",
    "scripts/tool/disabled.test.ts": lines("disabled"),
    "src/latest.ts": "// old\n",
  });
  const body = await pullRequestOf(factory, { scenario: "changed-tests" });

  // The first section of this name is the factory's; the agent's text comes last.
  expect(section(body, "Changed and deleted tests")).toBe(
    [
      "- deleted: `tests/deleted.test.ts`",
      "- moved, no longer runs as a test: `e2e/off.spec.ts` to `e2e/off.ts`",
      "- moved, no longer runs as a test: `scripts/tool/disabled.test.ts` to `scripts/tool/disabled.ts`",
      "- moved: `tests/renamed.test.ts` to `tests/moved/renamed.test.ts`",
      "- moved and changed: `tests/weakened.test.ts` to `tests/moved/weakened.test.ts`",
      "- changed: `e2e/app.spec.ts`",
      "- changed: `scripts/tool/check.test.sh`",
      "- changed: `tests/changed.test.ts`",
    ].join("\n"),
  );
  expect(body.indexOf("deleted: `tests/")).toBeLessThan(
    body.indexOf("None, I promise."),
  );
});

const PACKAGES = {
  "package.json": JSON.stringify({
    dependencies: { kept: "1.0.0", updated: "1.0.0", removed: "1.0.0" },
    devDependencies: { "@types/repacked": "1.0.0" },
  }),
  "package-lock.json": JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": {},
      "node_modules/kept": lockEntry("kept", "1.0.0"),
      "node_modules/updated": lockEntry("updated", "1.0.0"),
      "node_modules/@types/repacked": lockEntry("@types/repacked", "1.0.0"),
      "node_modules/removed": lockEntry("removed", "1.0.0"),
      "node_modules/promoted": lockEntry("promoted", "1.0.0"),
      "node_modules/helper": lockEntry("helper", "1.0.0"),
    },
  }),
};

test("new and updated packages are listed, whatever the agent claims", async () => {
  const factory = await createFactory();
  const script: Script = {
    steps: [
      {
        files: {
          "package.json": JSON.stringify({
            dependencies: { kept: "1.0.0", updated: "2.0.0", added: "3.0.0" },
            devDependencies: {
              "@types/repacked": "1.0.0",
              "@scope/tool": "^4.0.0",
              promoted: "1.0.0",
            },
          }),
          "package-lock.json": JSON.stringify({
            lockfileVersion: 3,
            packages: {
              "": {},
              "node_modules/kept": lockEntry("kept", "1.0.0"),
              "node_modules/updated": lockEntry("updated", "2.0.0"),
              "node_modules/added": lockEntry("added", "3.0.0"),
              "node_modules/@types/repacked": {
                ...lockEntry("@types/repacked", "1.0.0"),
                integrity: "sha512-other",
              },
              "node_modules/@scope/tool": lockEntry("@scope/tool", "4.5.6"),
              "node_modules/promoted": lockEntry("promoted", "1.0.0"),
              "node_modules/helper": lockEntry("helper", "1.0.1"),
              "node_modules/new-one": lockEntry("new-one", "1.0.0"),
              "node_modules/added/node_modules/new-one": lockEntry(
                "new-one",
                "2.0.0",
              ),
              "node_modules/@scope/new-two": lockEntry(
                "@scope/new-two",
                "1.0.0",
              ),
            },
          }),
        },
      },
    ],
    result: {
      notes: ["No packages were added or updated."],
      pullRequest: {
        title: "Change packages",
        description: "## Packages\n\nNone, I promise.",
      },
    },
  };
  factory.push({ ...PACKAGES, [SCRIPT_FILE]: JSON.stringify(script) });
  const body = await pullRequestOf(factory, { scenario: "scripted" });

  expect(section(body, "Packages")).toBe(
    [
      "- new: `added` `3.0.0`",
      "- new: `@\u200Bscope/tool` `^4.0.0`, locked at `4.5.6` (development)",
      "- new: `promoted` `1.0.0` (development)",
      "- updated: `updated` `1.0.0` to `2.0.0`",
      "- updated: `@\u200Btypes/repacked` `1.0.0`, same version from a different source or with a different checksum (development)",
      "- indirect packages: 2 added, 1 updated",
    ].join("\n"),
  );
});

test("malformed package files on main are reported and do not stop the PR", async () => {
  const factory = await createFactory();
  factory.push({
    "package.json": '{ "dependencies": { "broken": 1 } }',
    "package-lock.json": "[".repeat(100_000),
  });
  const body = await pullRequestOf(factory, { scenario: "success" });

  expect(section(body, "Packages")).toBe(
    ["package.json", "package-lock.json"]
      .map(
        (file) =>
          `- **\`${file}\` could not be read**, so this list may be incomplete. Check the file by hand.`,
      )
      .join("\n"),
  );
});

test("hostile names stay inline code, and long lists and texts are cut", async () => {
  const factory = await createFactory();
  factory.push({ "tests/odd\n## Forged\n`.test.ts": "// strict\n" });
  const body = await pullRequestOf(factory, { scenario: "hostile-names" });

  const packages = section(body, "Packages")?.split("\n") ?? [];
  expect(packages.slice(0, 2)).toEqual([
    "- new: `__proto__` `1.0.0`",
    "- new: ``` tick` ## Forged <!-- ``\uFFFD ``` `1.0.0`",
  ]);
  expect(packages.slice(50)).toEqual([
    "- and 4952 more",
    "- indirect packages: 0 added, 0 updated",
  ]);
  expect(section(body, "Changed and deleted tests")).toBe(
    "- changed: `` tests/odd ## Forged `.test.ts ``",
  );
  expect(body).not.toMatch(/^## Forged/m);
  expect(body).toMatch(/^Closes #30$/m);
  expect(body).toContain("Start of the description.");
  expect(body).toMatch(/Cut here, because GitHub allows no longer text\.\n$/);
});
