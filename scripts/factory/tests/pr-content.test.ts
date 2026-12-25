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
