// Whole runs with the Gemini adapter and the real relay. Google's agent CLI `agy` and the Gemini API
// are stand-ins.
import { expect, test } from "vitest";
import {
  DUMMY_MODEL_KEY,
  DUMMY_SPEND_LIMIT,
} from "../agents/fake/fake-agent.ts";
import { createFactory } from "./support/factory.ts";
import { isAgent } from "./support/relay-command.ts";
import {
  answerJson,
  modelAnswer,
  startApi,
  type Usage,
} from "./support/relay.ts";

/** How the stand-in for `agy` ends; it is in `support/bin/agy`. */
type Ending =
  | "success"
  | "gave up"
  | "refused commands"
  | "ends early"
  | "failing exit code"
  | "status ERROR"
  | "error after success"
  | "cut off"
  | "cannot start"
  | "hangs";

async function runGemini(
  ending: Ending,
  {
    settings = {},
    usage = { promptTokenCount: 10 },
  }: { settings?: Record<string, string>; usage?: Usage } = {},
) {
  const api = await startApi(answerJson(modelAnswer("Hi", usage)));
  const factory = await createFactory();
  factory.push({ "fake-agy.json": JSON.stringify({ ending }) });
  const run = await factory.run({
    settings: {
      FACTORY_AGENT: "gemini",
      FACTORY_MODEL: "gemini-helium",
      FAKE_GEMINI_API: api.url,
      ...settings,
    },
  });
  const [comment] = factory.github.comments;
  return {
    api,
    factory,
    run,
    comment: comment?.body ?? "",
    transcript: run.readAttachment("transcript.txt"),
  };
}

test("a ticket that Gemini builds becomes a PR", async () => {
  const { factory, transcript } = await runGemini("success");

  expect(factory.github.pullRequests).toHaveLength(1);
  expect(factory.github.pullRequests[0]?.body).toContain("Written by Gemini.");
  // Without the one that could not start.
  expect(factory.github.pullRequests[0]?.body).toContain(
    "Its transcript shows 2 in the whole run.",
  );
  expect(factory.git("show", "factory/30:gemini.txt")).toContain(
    factory.git("rev-parse", "main"),
  );
  expect(transcript).toContain('"permission_mode":"always-proceed"');
});

test("Gemini calls only its model, through the relay, with the real key added there", async () => {
  const { api, transcript } = await runGemini("success");

  expect(api.requests.map(({ url }) => url)).toEqual(
    Array(2).fill("/v1beta/models/gemini-helium:streamGenerateContent?alt=sse"),
  );
  for (const { headers } of api.requests)
    expect(headers["x-goog-api-key"]).toBe(DUMMY_MODEL_KEY);
  // The web search, which the relay refused, did not end the run.
  expect(transcript).toContain('"tool_name":"search_web"');
  expect(transcript).toContain("The relay has no price for this model");
});

test("a model that agy knows by itself is passed on by its ID", async () => {
  const { api, factory } = await runGemini("success", {
    settings: { FACTORY_MODEL: "gemini-4-carbon" },
  });

  expect(factory.github.pullRequests).toHaveLength(1);
  expect(api.requests[0]?.url).toContain("/models/gemini-4-carbon:");
});

test("neither the model key nor the spend limit gets into the agent's container", async () => {
  const { run, transcript } = await runGemini("success");

  const agent = run.containers.find(({ command }) => isAgent(command));
  expect(agent?.env).toEqual(["FACTORY_MODEL"]);
  // The output of `env`, run by the agent.
  expect(transcript).toContain("GEMINI_API_KEY=dummy-key");
  expect(transcript).toContain("AGY_CLI_DISABLE_AUTO_UPDATE=true");
  expect(transcript).not.toContain("FACTORY_");
  for (const secret of [DUMMY_MODEL_KEY, DUMMY_SPEND_LIMIT])
    expect(transcript).not.toContain(secret);
});

test("a ticket that Gemini gives up is reported with its reason", async () => {
  const { factory, comment } = await runGemini("gave up");

  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **gave up**");
  expect(comment).toContain("The ticket is too big.");
});

test("reaching the spend limit is reported as limit reached and keeps the commits", async () => {
  const { api, factory, comment, transcript, run } = await runGemini(
    "success",
    { usage: { promptTokenCount: 1e15 } },
  );

  expect(api.requests).toHaveLength(1);
  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **limit reached**");
  expect(comment).toContain("spend limit");
  expect(transcript).toContain("The spend limit of this run is reached.");
  for (const text of [comment, transcript, run.log])
    expect(text).not.toContain(DUMMY_SPEND_LIMIT);
});

test.each([
  "ends early",
  "failing exit code",
  "status ERROR",
  "error after success",
  "cut off",
  "cannot start",
] as const)(
  "the ending '%s' is reported as error, whatever the agent has done",
  async (ending) => {
    const { factory, comment } = await runGemini(ending);

    expect(factory.github.pullRequests).toEqual([]);
    expect(comment).toContain("Outcome: **error**");
    expect(comment).toContain("The agent's adapter reported an error.");
  },
);

test("the transcript shows why agy did not start", async () => {
  const { transcript } = await runGemini("cannot start");

  expect(transcript).toContain("could not start: something is missing");
});

test("refused commands do not stop a finished run, but the transcript shows them", async () => {
  const { factory, transcript } = await runGemini("refused commands");

  expect(factory.github.pullRequests).toHaveLength(1);
  expect(transcript).toContain('"denied_actions":[{"tool_name":"run_command"');
  expect(transcript).toContain("These actions were refused: run_command");
});

test.each(["success", "cut off"] as const)(
  "the transcript of the ending '%s' has no usage",
  async (ending) => {
    const { transcript } = await runGemini(ending);

    // All token counts in the stand-in start like this.
    expect(transcript).not.toMatch(/7770|77006|7,770/);
    // The rest of the text stays, and in one piece although it arrived in parts.
    expect(transcript).toMatch(
      /The function keeps its \$1\. I used total_tokens: \[removed\] so far\./,
    );
  },
);

test("the transcript has no token counts in sentences, but keeps other numbers", async () => {
  const { transcript } = await runGemini("success");

  for (const text of [
    "The input token count ([removed]) exceeds the maximum number of tokens allowed ([removed]).",
    "I used [removed] tokens, then [removed] input tokens and [removed] tokens.",
    "Tokens used: [removed]. The token count is [removed].",
    "I changed 1234 lines with tokens, see tokens.ts:1234. The parser returns 3 tokens, and `tokens[1000]` is the last of 1000 items.",
  ])
    expect(transcript).toContain(text);
});

test("Gemini is stopped at the time limit, and its commits and transcript survive", async () => {
  const { factory, comment, transcript } = await runGemini("hangs", {
    settings: { FACTORY_AGENT_TIME_LIMIT_MINUTES: "0.05" },
  });

  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **limit reached**");
  expect(comment).toContain("time limit");
  expect(factory.git("show", "factory/30:gemini.txt")).toContain("Started");
  expect(transcript).toContain('"event":"init"');
  expect(transcript).not.toContain("7770");
});
