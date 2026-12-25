import { existsSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { createFactory, RUN_URL } from "./support/factory.ts";
import { REPOSITORY, TRIGGER_LABEL } from "./support/github.ts";

type Factory = Awaited<ReturnType<typeof createFactory>>;

/** Runs the factory on ticket 30 and returns the comment that explains the refusal. */
async function expectRefusal(
  factory: Factory,
  ticket: NonNullable<Parameters<Factory["run"]>[0]>["ticket"] = {},
): Promise<string> {
  const branches = factory.branches();
  const pullRequests = [...factory.github.pullRequests];
  const { agentDir } = await factory.run({ ticket: { number: 30, ...ticket } });

  expect(existsSync(agentDir)).toBe(false);
  expect(factory.branches()).toEqual(branches);
  expect(factory.github.pullRequests).toEqual(pullRequests);
  expect(factory.github.labels.get(30)).toEqual(["ready-for-agent"]);
  expect(factory.github.comments).toHaveLength(1);
  expect(factory.github.comments[0]?.ticket).toBe(30);
  const comment = factory.github.comments[0]?.body ?? "";
  expect(comment).toContain(RUN_URL);
  return comment;
}

describe("a ticket with blockers", () => {
  test("is refused while any is open, and the comment names the open ones", async () => {
    const comment = await expectRefusal(await createFactory(), {
      blockedBy: [
        { number: 11, closed: true },
        { number: 12 },
        { number: 13, closed: true },
        { number: 14 },
        { number: 15, repository: "somebody/library" },
      ],
    });
    expect(comment).toContain("#12, #14, somebody/library#15");
    expect(comment).not.toMatch(/#11|#13/);
  });

  test("is built if all are closed", async () => {
    const factory = await createFactory();
    await factory.run({
      ticket: { blockedBy: [{ number: 11, closed: true }] },
    });
    expect(factory.github.pullRequests).toHaveLength(1);
    expect(factory.github.comments).toEqual([]);
  });
});

describe("a ticket with sub-issues", () => {
  test.each([
    ["open", [{ number: 11 }]],
    ["closed", [{ number: 11, closed: true }]],
  ])("is refused if they are %s", async (_, subIssues) => {
    const comment = await expectRefusal(await createFactory(), { subIssues });
    expect(comment).toContain("sub-issues");
  });
});

describe("a ticket with a factory PR", () => {
  const pullRequest = {
    title: "Jump",
    body: "",
    head: "factory/30",
    base: "main",
  };

  test("is refused while the PR is open, and the comment links to it", async () => {
    const factory = await createFactory();
    await factory.run({ ticket: { number: 30 } });
    expect(factory.github.pullRequests).toHaveLength(1);

    const comment = await expectRefusal(factory);
    expect(comment).toContain(`https://github.com/${REPOSITORY}/pull/1001`);
  });

  test("is built again once the PR is closed", async () => {
    const factory = await createFactory();
    factory.push({ "earlier.txt": "from an earlier run\n" }, "factory/30");
    factory.github.pullRequests.push({ ...pullRequest, closed: true });
    await factory.run({ ticket: { number: 30 } });

    expect(factory.github.comments).toEqual([]);
    expect(factory.github.pullRequests).toHaveLength(2);
  });

  test("is not blocked by PRs from forks or for other tickets", async () => {
    const factory = await createFactory();
    factory.github.pullRequests.push(
      { ...pullRequest, fork: true },
      { ...pullRequest, head: "factory/3" },
      { ...pullRequest, head: "factory/301" },
    );
    await factory.run({ ticket: { number: 30 } });

    expect(factory.github.comments).toEqual([]);
    expect(factory.github.pullRequests).toHaveLength(4);
  });

  test("is refused even if many forks have a PR from a branch of that name", async () => {
    const factory = await createFactory();
    const fromFork = { ...pullRequest, fork: true };
    factory.github.pullRequests.push(fromFork, { ...fromFork }, pullRequest);

    const comment = await expectRefusal(factory);
    expect(comment).toContain("/pull/1003");
    expect(comment).not.toMatch(/pull\/100[12]/);
  });
});

test("a ticket with several problems is refused with all of them", async () => {
  const comment = await expectRefusal(await createFactory(), {
    author: "stranger",
    blockedBy: [{ number: 12 }],
    subIssues: [{ number: 11 }],
  });
  expect(comment).toContain("trusted author");
  expect(comment).toContain("#12");
  expect(comment).toContain("sub-issues");
});

describe("nothing happens on GitHub if the answer about the ticket's state", () => {
  const lastPage = { hasNextPage: false, endCursor: null };
  const empty = { totalCount: 0, nodes: [], pageInfo: lastPage };
  const faults = {
    "has an error": { page: empty, errors: [{ type: "FORBIDDEN" }] },
    "has a gap": { page: { ...empty, totalCount: 1, nodes: [null] } },
    "has fewer entries than it says": { page: { ...empty, totalCount: 1 } },
    "does not say where the next page starts": {
      page: { ...empty, pageInfo: { hasNextPage: true, endCursor: null } },
    },
  };
  const cases = Object.entries(faults).flatMap(([fault, answer]) =>
    ["Blockers", "SubIssues", "PullRequests"].map(
      (query) => [fault, query, answer] as const,
    ),
  );

  test.each(cases)("%s (%s)", async (_, query, answer) => {
    const factory = await createFactory();
    factory.github.faultyAnswers.set(query, answer);
    await expect(factory.run({ ticket: { number: 30 } })).rejects.toThrow(
      new RegExp(`prepare.ts ended with 1[^]*the query ${query}`),
    );

    expect(factory.branches()).toEqual(["main"]);
    expect(factory.github.pullRequests).toEqual([]);
    expect(factory.github.comments).toEqual([]);
    expect(factory.github.labels.get(30)).toContain(TRIGGER_LABEL);
  });
});
