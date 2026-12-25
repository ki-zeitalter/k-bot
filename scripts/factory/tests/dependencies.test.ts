import { expect, test } from "vitest";
import { createFactory } from "./support/factory.ts";

test("the agent finds the dependencies installed", async () => {
  const factory = await createFactory();
  await factory.run({ scenario: "uses-dependencies" });

  expect(factory.github.pullRequests).toHaveLength(1);
});

test("if the dependencies cannot be installed, no agent starts and the ticket says why", async () => {
  const factory = await createFactory();
  factory.push({ "fake-npm-fails": "" });
  await factory.run();

  expect(factory.github.pullRequests).toEqual([]);
  expect(factory.branches()).toEqual(["main"]);
  const [comment] = factory.github.comments;
  expect(comment?.body).toContain("Outcome: **error**");
  expect(comment?.body).toContain("dependencies could not be installed");
});
