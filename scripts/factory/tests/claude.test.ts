import { expect, test } from "vitest";
import { DUMMY_SPEND_LIMIT } from "../agents/fake/fake-agent.ts";
import { createFactory } from "./support/factory.ts";

/** How the stand-in for Claude Code ends; it is in `support/bin/claude`. */
type Ending =
  | "success"
  | "spend limit"
  | "API error"
  | "cut off"
  | "cannot start"
  | "hangs";

/** Runs the ticket with the Claude adapter and a stand-in for Claude Code itself. */
async function runClaude(
  ending: Ending,
  settings: Record<string, string> = {},
) {
  const factory = await createFactory();
  factory.push({ "fake-claude.json": JSON.stringify({ ending }) });
  const run = await factory.run({
    settings: {
      FACTORY_AGENT: "claude",
      FACTORY_MODEL: "claude-test-1",
      ...settings,
    },
  });
  const [comment] = factory.github.comments;
  return {
    factory,
    comment: comment?.body ?? "",
    transcript: run.readAttachment("transcript.txt"),
    log: run.log,
  };
}

test("a ticket that Claude builds becomes a PR", async () => {
  const { factory, transcript } = await runClaude("success");

  expect(factory.github.pullRequests).toHaveLength(1);
  expect(factory.github.pullRequests[0]?.body).toContain("Written by Claude.");
  // Without the one that could not start.
  expect(factory.github.pullRequests[0]?.body).toContain(
    "Its transcript shows 2 in the whole run.",
  );
  expect(factory.git("show", "factory/30:claude.txt")).toContain(
    factory.git("rev-parse", "main"),
  );
  expect(transcript).toContain('"model":"claude-test-1"');
});

test("Claude gets the settings of the run, and none of the repo's", async () => {
  const { transcript } = await runClaude("success");

  const init: unknown = JSON.parse(transcript.split("\n")[0] ?? "");
  expect(init).toMatchObject({
    type: "system",
    model: "claude-test-1",
    apiKeySource: "ANTHROPIC_API_KEY",
    permissionMode: "bypassPermissions",
    // Would otherwise bring hooks and CLAUDE.md files that are meant for developers.
    settingSources: "",
    // Above all no WebSearch, which the container's firewall cannot stop.
    tools: ["Bash", "Read", "Edit", "Write", "Agent"],
  });
});

test("the commands Claude runs do not get the model key or the factory's settings", async () => {
  const { transcript } = await runClaude("success");

  expect(transcript).toContain(String.raw`\nPATH\n`);
  expect(transcript).not.toMatch(/(ANTHROPIC|FACTORY)_\w+\\n/);
});

test("reaching the spend limit is reported as limit reached and keeps the commits", async () => {
  const { factory, comment, transcript, log } = await runClaude("spend limit");

  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **limit reached**");
  expect(comment).toContain("spend limit");
  expect(factory.git("show", "factory/30:claude.txt")).toContain("Started");
  // The limit itself is confidential.
  for (const text of [comment, transcript, log])
    expect(text).not.toContain(DUMMY_SPEND_LIMIT);
  expect(transcript).toContain("Reached maximum budget");
});

test.each(["API error", "cut off", "cannot start"] as const)(
  "the ending '%s' is reported as error",
  async (ending) => {
    const { factory, comment } = await runClaude(ending);

    expect(factory.github.pullRequests).toEqual([]);
    expect(comment).toContain("Outcome: **error**");
    // And not that the result file is missing, which would hide the cause.
    expect(comment).toContain("The agent's adapter reported an error.");
    expect(factory.branches().includes("factory/30")).toBe(
      ending === "cut off",
    );
  },
);

test("the transcript shows why Claude Code did not start", async () => {
  const { transcript } = await runClaude("cannot start");

  expect(transcript).toContain("could not start: something is missing");
});

test.each(["success", "spend limit", "cut off"] as const)(
  "the transcript of the ending '%s' has no amounts and token counts",
  async (ending) => {
    const { transcript } = await runClaude(ending);

    // All of them start like this in the stand-in.
    expect(transcript).not.toMatch(/88\.0|77700|\$3/);
    // The rest of the text stays, even if it looks similar.
    expect(transcript).toContain("The function keeps its $1.");
  },
);

test("Claude is stopped at the time limit, and its commits and transcript survive", async () => {
  const { factory, comment, transcript } = await runClaude("hangs", {
    FACTORY_AGENT_TIME_LIMIT_MINUTES: "0.05",
  });

  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **limit reached**");
  expect(comment).toContain("time limit");
  expect(factory.git("show", "factory/30:claude.txt")).toContain("Started");
  expect(transcript).toContain("claude-test-1");
});

/** FACTORY_DEADLINE as if so many minutes were left until the workflow stops the agent stage. */
const minutesLeft = (minutes: number) =>
  String(Math.floor(Date.now() / 1000) + minutes * 60);

test("Claude is stopped before its time limit if the job would run out of time", async () => {
  // Everything after the agent needs 19 minutes. Waiting for the rest would take too long here, so
  // this looks at what the agent is told.
  const { factory, transcript } = await runClaude("success", {
    FACTORY_DEADLINE: minutesLeft(27),
  });

  expect(factory.github.pullRequests).toHaveLength(1);
  expect(transcript).toContain("The prompt gives 7 minutes.");
});

test("no agent starts if the job has no time left for it", async () => {
  const factory = await createFactory();
  const { attachments } = await factory.run({
    settings: { FACTORY_DEADLINE: minutesLeft(19) },
  });

  expect(attachments).toEqual([]);
  expect(factory.branches()).toEqual(["main"]);
  const [comment] = factory.github.comments;
  expect(comment?.body).toContain("Outcome: **error**");
  expect(comment?.body).toContain("no time left for the agent");
});
