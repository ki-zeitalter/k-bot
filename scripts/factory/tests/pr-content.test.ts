import { expect, test } from "vitest";
import { createFactory, type RunOptions } from "./support/factory.ts";

type Factory = Awaited<ReturnType<typeof createFactory>>;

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
  expect(body).toContain("Sub-agents did the self-review.");
});

test("empty lists are left out, but not who did the self-review", async () => {
  const factory = await createFactory();
  const body = await pullRequestOf(factory, { scenario: "success" });

  expect(body.match(/^## .*$/gm)).toEqual(["## Description"]);
  expect(body).toContain("The agent reviewed its work without sub-agents.");
});

test("changed, moved and deleted tests are listed, whatever the agent claims", async () => {
  const factory = await createFactory();
  const lines = (name: string) =>
    Array.from({ length: 20 }, (_, i) => `// ${name}, line ${i}\n`).join("");
  factory.push({
    "tests/changed.test.ts": "// strict\n",
    "tests/deleted.test.ts": lines("deleted"),
    "tests/renamed.test.ts": lines("renamed"),
    "tests/restored.test.ts": "// restored\n",
    "tests/untouched.test.ts": "// untouched\n",
    "e2e/app.spec.ts": "// strict\n",
    "scripts/tests/tool.test.sh": "# strict\n",
    "scripts/tool/disabled.test.ts": lines("disabled"),
    "src/latest.ts": "// old\n",
  });
  const body = await pullRequestOf(factory, { scenario: "changed-tests" });

  // The first section of this name is the factory's; the agent's text comes last.
  expect(section(body, "Changed and deleted tests")).toBe(
    [
      "- deleted: `tests/deleted.test.ts`",
      "- moved: `scripts/tool/disabled.test.ts` to `scripts/tool/disabled.ts`",
      "- moved: `tests/renamed.test.ts` to `tests/moved/renamed.test.ts`",
      "- changed: `e2e/app.spec.ts`",
      "- changed: `scripts/tests/tool.test.sh`",
      "- changed: `tests/changed.test.ts`",
    ].join("\n"),
  );
  expect(body.indexOf("deleted: `tests/")).toBeLessThan(
    body.indexOf("None, I promise."),
  );
});
