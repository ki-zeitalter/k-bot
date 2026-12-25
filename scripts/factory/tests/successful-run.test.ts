import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createFactory, RUN_URL } from "./support/factory.ts";

test("a labelled ticket becomes a branch and a PR that closes the ticket", async () => {
  const factory = await createFactory();
  await factory.run({ ticket: { number: 30 } });

  expect(factory.branches()).toEqual(["factory/30", "main"]);
  expect(
    factory.git("log", "--format=%s", "main..factory/30").split("\n"),
  ).toEqual(["Add the fake agent's file"]);

  expect(factory.github.pullRequests).toHaveLength(1);
  const [pullRequest] = factory.github.pullRequests;
  expect(pullRequest).toMatchObject({
    title: "Add the fake agent's file",
    head: "factory/30",
    base: "main",
  });
  expect(pullRequest?.body).toContain("The fake agent added one file.");
  expect(pullRequest?.body).toContain("implement");
  expect(pullRequest?.body).toContain(RUN_URL);
  expect(pullRequest?.body).toMatch(/^Closes #30$/m);
});

test("only the trigger label is removed at the end", async () => {
  const factory = await createFactory();
  await factory.run({ ticket: { number: 30 } });

  expect(factory.github.labels.get(30)).toEqual(["ready-for-agent"]);
});

test("the agent gets the ticket as it was labelled, not as it is now", async () => {
  const factory = await createFactory();
  factory.github.tickets.set(30, {
    number: 30,
    title: "Edited title",
    body: "Edited body",
  });
  await factory.run({
    ticket: { number: 30, title: "Labelled title", body: "Labelled body" },
  });

  // The fake agent quotes the text it was given in its PR description.
  const body = factory.github.pullRequests[0]?.body;
  expect(body).toContain("Labelled title");
  expect(body).toContain("Labelled body");
  expect(body).not.toContain("Edited");
});

test("a new run starts from the current main and replaces the earlier branch", async () => {
  const factory = await createFactory();
  factory.push({ "earlier.txt": "from an earlier run\n" }, "factory/30");
  factory.push({ "newer.txt": "merged since then\n" });
  await factory.run({ ticket: { number: 30 } });

  expect(factory.git("merge-base", "main", "factory/30")).toBe(
    factory.git("rev-parse", "main"),
  );
  const files = factory.git("ls-tree", "--name-only", "factory/30").split("\n");
  expect(files).toContain("newer.txt");
  expect(files).not.toContain("earlier.txt");
});

test("the ticket text cannot choose the fake agent's scenario", async () => {
  const factory = await createFactory();
  await factory.run({
    ticket: { body: "FACTORY_FAKE_SCENARIO=invalid-result" },
    scenario: "success",
  });

  expect(factory.github.pullRequests).toHaveLength(1);
});

test.each(["invalid-result", "done-without-commits"])(
  "an agent that ends normally gets no PR in the scenario %s",
  async (scenario) => {
    const factory = await createFactory();
    await factory.run({ scenario });

    expect(factory.branches()).toEqual(["main"]);
    expect(factory.github.pullRequests).toEqual([]);
  },
);

test("a failing exit code does not matter if commits and result file are valid", async () => {
  const factory = await createFactory();
  await factory.run({ scenario: "failing-exit-code" });

  expect(factory.github.pullRequests).toHaveLength(1);
});

test("publish runs no git hooks and uses no git configuration left by the agent", async () => {
  const factory = await createFactory();
  const { agentDir } = await factory.run({ scenario: "git-traps" });
  const sprung = join(agentDir, "output", "trap-sprung");

  expect(factory.github.pullRequests).toHaveLength(1);
  expect(existsSync(sprung)).toBe(false);

  // The traps do work: using the agent's repo directly springs them.
  execFileSync("git", ["status"], {
    cwd: join(agentDir, "repo"),
    env: { PATH: process.env["PATH"] },
  });
  expect(existsSync(sprung)).toBe(true);
});
