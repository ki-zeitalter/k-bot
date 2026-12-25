import { expect, test } from "vitest";
import { SCRIPT_FILE, type Script } from "../agents/fake/scenarios/scripted.ts";
import { createFactory, RUN_URL, type RunOptions } from "./support/factory.ts";

type Factory = Awaited<ReturnType<typeof createFactory>>;

/** Checks what is the same after every unsuccessful run, and returns the report on the ticket. */
function expectReport(factory: Factory, outcome: string): string {
  expect(factory.github.pullRequests).toEqual([]);
  expect(factory.github.labels.get(30)).toEqual(["ready-for-agent"]);
  expect(factory.github.comments).toHaveLength(1);
  const [comment] = factory.github.comments;
  expect(comment?.ticket).toBe(30);
  expect(comment?.body).toContain(`Outcome: **${outcome}**`);
  expect(comment?.body).toContain("`implement`");
  expect(comment?.body).toContain(RUN_URL);
  return comment?.body ?? "";
}

/** A run on a repo that has a branch from an earlier run of the same ticket. */
async function runAfterEarlierRun(options: RunOptions) {
  const factory = await createFactory();
  factory.push({ "earlier.txt": "from an earlier run\n" }, "factory/30");
  const earlier = factory.git("rev-parse", "factory/30");
  const { log } = await factory.run(options);
  return { factory, earlier, log };
}

function expectCommitsPushed(factory: Factory, report: string): void {
  const files = factory.git("ls-tree", "--name-only", "factory/30").split("\n");
  expect(files).not.toContain("earlier.txt");
  expect(factory.git("rev-list", "--count", "main..factory/30")).toBe("1");
  expect(report).toContain("The commits of this run are on the branch");
  expect(report).toContain("factory/30");
}

function expectNothingPushed(
  factory: Factory,
  earlier: string,
  report: string,
): void {
  expect(factory.git("rev-parse", "factory/30")).toBe(earlier);
  expect(report).toContain("it is from an earlier run");
}

test("an agent that gives up explains itself on the ticket and keeps its commits", async () => {
  const { factory } = await runAfterEarlierRun({ scenario: "gave-up" });

  const report = expectReport(factory, "gave up");
  expectCommitsPushed(factory, report);
  expect(report).toContain("The work does not fit one run.");
  expect(report).toContain("- The fake agent's file");
  expect(report).toContain("- Everything else");
  expect(report).toMatch(/split/i);
  expect(report).toContain("- One ticket for the landing");
});

test("an agent that gives up also reports what else would improve the spec", async () => {
  const factory = await createFactory();
  const script: Script = {
    steps: [],
    outcome: "gave up",
    result: {
      summary: "Built the jump, but not the landing.",
      seams: { agreed: [], added: [{ seam: "The clock", reason: "No other" }] },
      assumptions: ["The jump takes a second"],
      openFindings: ["The object sinks into the ground"],
      notes: ["The glossary lacks a term"],
    },
  };
  factory.push({ [SCRIPT_FILE]: JSON.stringify(script) });
  await factory.run({ scenario: "scripted" });

  const report = expectReport(factory, "gave up");
  for (const text of [
    "### Summary\n\nBuilt the jump, but not the landing.",
    "### Assumptions\n\n- The jump takes a second",
    "### Test seams that were not agreed\n\n- The clock\n  Reason: No other",
    "### Open review findings\n\n- The object sinks into the ground",
    "### Notes on glossary and ADRs\n\n- The glossary lacks a term",
  ])
    expect(report).toContain(text);
});

test("without commits, an earlier branch stays and the report says so", async () => {
  const { factory, earlier } = await runAfterEarlierRun({
    scenario: "gave-up-without-commits",
  });

  const report = expectReport(factory, "gave up");
  expectNothingPushed(factory, earlier, report);
  expect(report).toContain("The spec contradicts ADR 0002.");
  expect(report).not.toMatch(/split/i);
});

test.each([
  ["limit-reached", "limit reached"],
  ["agent-error", "error"],
  ["crash", "error"],
  ["missing-result", "error"],
  ["invalid-result", "error"],
  ["result-claims-limit", "error"],
])(
  "the scenario %s is reported as %s and keeps its commits",
  async (scenario, outcome) => {
    const { factory } = await runAfterEarlierRun({ scenario });

    expectCommitsPushed(factory, expectReport(factory, outcome));
  },
);

test.each([
  ["limit-reached-without-commits", "limit reached"],
  ["done-without-commits", "error"],
  ["rewritten-history", "error"],
])(
  "the scenario %s is reported as %s and pushes nothing",
  async (scenario, outcome) => {
    const { factory, earlier } = await runAfterEarlierRun({ scenario });

    expectNothingPushed(factory, earlier, expectReport(factory, outcome));
  },
);

test.each([
  ["cannot start the agent", { FACTORY_AGENT: "unknown" }],
  ["cannot start the container", { FACTORY_SANDBOX: "/nonexistent" }],
])(
  "a run whose agent stage %s is reported as error",
  async (_, settings: Record<string, string>) => {
    const { factory, earlier } = await runAfterEarlierRun({ settings });

    expectNothingPushed(factory, earlier, expectReport(factory, "error"));
  },
);

test.each(["failed-checks", "uncommitted-fix"])(
  "the scenario %s fails check:all, although the agent says it is done",
  async (scenario) => {
    const { factory } = await runAfterEarlierRun({ scenario });

    const report = expectReport(factory, "failed checks");
    expectCommitsPushed(factory, report);
    expect(report).toContain("- `check:all`");
    expect(report).not.toContain("Repowise");
  },
);

test("files the agent did not commit do not influence the checks", async () => {
  const factory = await createFactory();
  await factory.run({ scenario: "uncommitted-mess" });

  expect(factory.github.pullRequests).toHaveLength(1);
  expect(factory.github.comments).toEqual([]);
});

test.each([
  ["health", 1],
  ["security", 1],
  ["security", 2],
])(
  "Repowise %s ending with exit code %i counts as a failed check",
  async (gate, exitCode) => {
    const factory = await createFactory();
    factory.push({
      "fake-repowise.json": JSON.stringify({ [gate]: exitCode }),
    });
    await factory.run();

    const report = expectReport(factory, "failed checks");
    expectCommitsPushed(factory, report);
    expect(report).toContain("- Repowise health and security");
    expect(report).not.toContain("check:all");
  },
);

test("checks that exceed their time limit count as failed", async () => {
  const factory = await createFactory();
  factory.push({ "check.mjs": "setInterval(() => {}, 1000);\n" });
  await factory.run({ settings: { FACTORY_CHECKS_TIME_LIMIT_SECONDS: "5" } });

  const report = expectReport(factory, "failed checks");
  expectCommitsPushed(factory, report);
  expect(report).toMatch(/- `check:all`.*time limit/);
});

test("a report that is too long for a comment is shortened", async () => {
  const { factory, earlier } = await runAfterEarlierRun({
    scenario: "gave-up-at-length",
  });

  const report = expectReport(factory, "gave up");
  expectNothingPushed(factory, earlier, report);
  expect(report).toContain("Too long.");
});

test.each(["success", "gave-up"])(
  "if GitHub rejects the push of the scenario %s, the ticket says so and the run fails",
  async (scenario) => {
    const factory = await createFactory();
    factory.rejectPushes();
    await expect(factory.run({ scenario })).rejects.toThrow(
      "publish.ts ended with 1",
    );

    const report = expectReport(factory, "error");
    expect(report).toContain("could not publish");
    expect(report).toContain("This run pushed nothing.");
    expect(factory.branches()).toEqual(["main"]);
  },
);

test("if GitHub does not open the PR, the ticket says so and names the branch", async () => {
  const factory = await createFactory();
  factory.github.refusesPullRequests = true;
  await expect(factory.run()).rejects.toThrow("publish.ts ended with 1");

  const report = expectReport(factory, "error");
  expect(report).toContain("could not publish");
  expectCommitsPushed(factory, report);
});
