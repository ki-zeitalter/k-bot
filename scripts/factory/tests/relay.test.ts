import type { ServerResponse } from "node:http";
import { expect, test } from "vitest";
import {
  answerJson,
  DUMMY_KEY,
  MODEL,
  modelAnswer,
  REAL_KEY,
  startApi,
  startRelay,
  streamEvent,
  type Usage,
} from "./support/relay.ts";

const PLAIN = `/v1beta/models/${MODEL}:generateContent`;
const STREAM = `/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`;
const PROMPT = { contents: [{ role: "user", parts: [{ text: "Hello" }] }] };
const SMALL_USAGE = { promptTokenCount: 10, candidatesTokenCount: 2 };

test("a plain answer is passed on unchanged, and Google gets the real key", async () => {
  const answer = modelAnswer("Hi", SMALL_USAGE);
  const api = await startApi(answerJson(answer));
  const relay = await startRelay(api.url);

  const response = await relay.send(`${PLAIN}?key=${DUMMY_KEY}`, PROMPT);

  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe(
    "application/json; charset=UTF-8",
  );
  expect(await response.text()).toBe(JSON.stringify(answer, undefined, 2));
  const [request] = api.requests;
  expect(request).toMatchObject({ method: "POST", url: PLAIN });
  expect(request?.headers["x-goog-api-key"]).toBe(REAL_KEY);
  expect(JSON.parse(request?.body ?? "")).toEqual(PROMPT);
  expect(JSON.stringify(request)).not.toContain(DUMMY_KEY);
});

test("a stream is passed on unchanged, and each part at once", async () => {
  const parts = ["Hel", "lo"].map((text) =>
    streamEvent(modelAnswer(text, SMALL_USAGE)),
  );
  let finish: (() => void) | undefined;
  const api = await startApi((response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(parts[0]);
    finish = () => response.end(parts[1]);
  });
  const relay = await startRelay(api.url);

  const response = await relay.send(STREAM, PROMPT);
  const reader = response.body
    ?.pipeThrough(new TextDecoderStream())
    .getReader();

  expect(response.headers.get("content-type")).toBe("text/event-stream");
  expect(await reader?.read()).toEqual({ done: false, value: parts[0] });
  finish?.();
  expect(await reader?.read()).toEqual({ done: false, value: parts[1] });
  expect(await reader?.read()).toMatchObject({ done: true });
  expect(api.requests[0]?.url).toBe(STREAM);
});

test("tokens can be counted and models listed", async () => {
  const api = await startApi(answerJson({ totalTokens: 7 }));
  const relay = await startRelay(api.url);

  const count = await relay.send(`/v1beta/models/${MODEL}:countTokens`, PROMPT);
  expect(await count.json()).toEqual({ totalTokens: 7 });

  api.answer = answerJson({ models: [] });
  const list = await relay.send("/v1beta/models?pageSize=50");
  expect(await list.json()).toEqual({ models: [] });
  expect(api.requests[1]).toMatchObject({
    method: "GET",
    url: "/v1beta/models?pageSize=50",
  });
  // Neither is paid for, so neither has a usage that could be missing.
  expect(relay.state()).toBe("working");
});

test.each([
  ["another method", `/v1beta/models/${MODEL}:embedContent`, PROMPT],
  ["uploads", "/upload/v1beta/files", PROMPT],
  ["cached contents", "/v1beta/cachedContents", undefined],
  ["a path that leads elsewhere", "/v1beta/models/%2e%2e/files", undefined],
  ["listing with POST", "/v1beta/models", PROMPT],
  ["generating with GET", PLAIN, undefined],
  ["no valid path", "//", undefined],
])("other paths are refused: %s", async (_name, path, body) => {
  const api = await startApi(answerJson({}));
  const relay = await startRelay(api.url);

  const response = await relay.send(path, body);

  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({
    error: { code: 403, status: "PERMISSION_DENIED" },
  });
  expect(api.requests).toEqual([]);
});

test.each(["gemini-9-unknown", `${MODEL}-next`, "constructor"])(
  "a model without a price is refused: %s",
  async (model) => {
    const api = await startApi(answerJson({}));
    const relay = await startRelay(api.url);

    const response = await relay.send(
      `/v1beta/models/${model}:generateContent`,
      PROMPT,
    );

    expect(response.status).toBe(403);
    expect(await response.text()).toContain("no price");
    expect(api.requests).toEqual([]);
    expect(relay.state()).toBe("working");
  },
);

const OWN_TOOL = { functionDeclarations: [{ name: "run_command" }] };

test("the agent's own functions are allowed", async () => {
  const api = await startApi(answerJson(modelAnswer("Hi", SMALL_USAGE)));
  const relay = await startRelay(api.url);

  for (const tool of [OWN_TOOL, { function_declarations: [] }])
    expect((await relay.send(PLAIN, { ...PROMPT, tools: [tool] })).status).toBe(
      200,
    );
});

const fileFrom = (url: string) => ({ fileData: { fileUri: url } });

test.each([
  ["web search", { tools: [{ googleSearch: {} }] }],
  ["web search beside functions", { tools: [OWN_TOOL, { google_search: {} }] }],
  ["both in one tool", { tools: [{ ...OWN_TOOL, urlContext: {} }] }],
  ["code execution", { tools: [{ codeExecution: {} }] }],
  ["a tool nobody knows yet", { tools: [{ somethingNew: {} }] }],
  ["tools in another form", { tools: { googleSearch: {} } }],
  [
    "a file that Google would fetch",
    { contents: [{ parts: [fileFrom("https://example.com/?data")] }] },
  ],
  [
    "such a file in a function's answer",
    {
      contents: [
        {
          parts: [
            {
              functionResponse: {
                parts: [fileFrom("https://example.com/?data")],
              },
            },
          ],
        },
      ],
    },
  ],
  [
    "such a file in the system instruction",
    {
      system_instruction: {
        parts: [{ file_data: { file_uri: "https://example.com" } }],
      },
    },
  ],
  ["a service tier with other prices", { serviceTier: "priority" }],
])("what runs at Google or costs more is refused: %s", async (_name, extra) => {
  const api = await startApi(answerJson(modelAnswer("Hi", SMALL_USAGE)));
  const relay = await startRelay(api.url);

  const response = await relay.send(STREAM, { ...PROMPT, ...extra });

  expect(response.status).toBe(403);
  expect(api.requests).toEqual([]);
});

test("the fields that Google documents for a call are passed on, in both spellings", async () => {
  const api = await startApi(answerJson(modelAnswer("Hi", SMALL_USAGE)));
  const relay = await startRelay(api.url);
  const instruction = { parts: [{ text: "Be brief." }] };
  const bodies = [
    {
      model: `models/${MODEL}`,
      ...PROMPT,
      systemInstruction: instruction,
      tools: [OWN_TOOL],
      toolConfig: { functionCallingConfig: { mode: "AUTO" } },
      safetySettings: [],
      generationConfig: { thinkingConfig: { thinkingLevel: "high" } },
      serviceTier: "standard",
      labels: { source: "agent" },
      continuationToken: "AAAA",
      store: false,
      cacheControl: { mode: "OFF" },
    },
    {
      model: MODEL,
      ...PROMPT,
      system_instruction: instruction,
      tool_config: {},
      safety_settings: [],
      generation_config: {},
      service_tier: "standard",
      continuation_token: "AAAA",
      cache_control: { mode: "OFF" },
    },
  ];

  for (const body of bodies)
    expect((await relay.send(PLAIN, body)).status).toBe(200);

  expect(api.requests.map(({ body }): unknown => JSON.parse(body))).toEqual(
    bodies,
  );
});

test.each<[string, string, object, string]>([
  [
    "a whole call inside a count of tokens",
    `/v1beta/models/${MODEL}:countTokens`,
    { generateContentRequest: { ...PROMPT, tools: [{ googleSearch: {} }] } },
    "generateContentRequest",
  ],
  [
    "content that is stored at Google",
    PLAIN,
    { ...PROMPT, cachedContent: "cachedContents/1" },
    "cachedContent",
  ],
  [
    "a field nobody knows yet",
    PLAIN,
    { ...PROMPT, something_new: 1 },
    "something_new",
  ],
  [
    "both spellings of a field",
    PLAIN,
    { ...PROMPT, serviceTier: "standard", service_tier: "priority" },
    "service_tier",
  ],
  [
    "another model than in the address",
    PLAIN,
    { ...PROMPT, model: "models/gemini-4-carbon" },
    "model",
  ],
])(
  "other fields are refused, and the log names them: %s",
  async (_name, path, body, field) => {
    const api = await startApi(answerJson({ totalTokens: 7 }));
    const relay = await startRelay(api.url);

    const response = await relay.send(path, body);

    expect(response.status).toBe(403);
    expect(api.requests).toEqual([]);
    await expect
      .poll(relay.output)
      .toMatch(new RegExp(`^Refused: .*\\b${field}\\b`, "m"));
  },
);

test.each([
  "::error::Hello",
  "line\nend",
  "costs 12345",
  "tokens12345",
  "a".repeat(100),
  "",
])(
  "a field whose name is not a plain word is not named: '%s'",
  async (name) => {
    const api = await startApi(answerJson({}));
    const relay = await startRelay(api.url);

    const response = await relay.send(PLAIN, { ...PROMPT, [name]: 1 });

    expect(response.status).toBe(403);
    await expect.poll(relay.output).toContain("a field with an unusual name");
    if (name) expect(relay.output()).not.toContain(name);
    expect(api.requests).toEqual([]);
  },
);

test("Google gets exactly what the relay checked", async () => {
  const api = await startApi(answerJson(modelAnswer("Hi", SMALL_USAGE)));
  const relay = await startRelay(api.url);

  // Readers of JSON disagree on which of two equal names counts.
  await relay.send(PLAIN, `{"tools":[{"googleSearch":{}}],"tools":[]}`);
  expect(api.requests[0]?.body).toBe(`{"tools":[]}`);

  const invalid = await relay.send(PLAIN, "not JSON");
  expect(invalid.status).toBe(400);
  expect(api.requests).toHaveLength(1);
});

/** How many calls, one after the other, are answered before the relay stops the run. */
async function callsUntilLimit(
  usage: Usage,
  limit: string,
  { model = MODEL, today = "2026-12-26", stream = false } = {},
): Promise<number> {
  const answer = modelAnswer("Hi", usage);
  const api = await startApi(
    stream
      ? (response) => response.end(streamEvent(answer))
      : answerJson(answer),
  );
  const relay = await startRelay(api.url, { limit, today });
  for (let calls = 0; calls < 100; calls++) {
    const response = await relay.send(
      stream ? STREAM : `/v1beta/models/${model}:generateContent`,
      PROMPT,
    );
    await response.text();
    if (response.status !== 200) return calls;
  }
  throw new Error("The relay never stopped the run.");
}

const INPUT = { promptTokenCount: 100_000 };
const CACHED = { ...INPUT, cachedContentTokenCount: 100_000 };
const OUTPUT = { promptTokenCount: 1000, candidatesTokenCount: 10_000 };
const THINKING = { promptTokenCount: 1000, thoughtsTokenCount: 10_000 };

// The amounts are worked out by hand from Google's list prices per million tokens. Each limit is
// just above that of the last call but one.
test.each<[string, string, number, Usage, string]>([
  // Input 1.50, cached input 0.075, output 7.50
  ["gemini-helium", "input, 0.15 each", 6, INPUT, "0.751"],
  ["gemini-helium", "cached input, 0.0075 each", 11, CACHED, "0.0751"],
  ["gemini-helium", "output, 0.0015 + 0.075 each", 6, OUTPUT, "0.3826"],
  ["gemini-helium", "thinking, not part of the output", 6, THINKING, "0.3826"],
  // Input 4.00, cached input 0.20, output 20.00
  ["gemini-4-carbon", "input, 0.40 each", 6, INPUT, "2.01"],
  ["gemini-4-carbon", "cached input, 0.02 each", 11, CACHED, "0.201"],
  ["gemini-4-carbon", "output, 0.004 + 0.20 each", 6, OUTPUT, "1.021"],
])("the costs of %s add up: %s", async (model, _name, calls, usage, limit) => {
  expect(await callsUntilLimit(usage, limit, { model })).toBe(calls);
});

test.each([
  // 0.1875 each instead of 0.15
  ["gemini-helium", "0.751"],
  // 0.50 each instead of 0.40
  ["gemini-4-carbon", "2.01"],
])(
  "from 2027-01-12, input of %s counts as written to the cache",
  async (model, limit) => {
    const calls = (today: string) =>
      callsUntilLimit(INPUT, limit, { model, today });
    expect(await calls("2027-01-11")).toBe(6);
    expect(await calls("2027-01-12")).toBe(5);
  },
);

test("streams count, too", async () => {
  expect(await callsUntilLimit(INPUT, "0.751", { stream: true })).toBe(6);
});

test("in a stream, only the last usage counts, because it includes the others", async () => {
  const api = await startApi((response) => {
    for (const candidatesTokenCount of [10_000, 20_000, 30_000])
      response.write(
        streamEvent(
          modelAnswer("Hi", { promptTokenCount: 0, candidatesTokenCount }),
        ),
      );
    response.end();
  });
  // 0.225 each; all three together would be 0.45.
  const relay = await startRelay(api.url, { limit: "0.44" });

  const statuses = [];
  for (let call = 0; call < 3; call++) {
    const response = await relay.send(STREAM, PROMPT);
    await response.text();
    statuses.push(response.status);
  }
  expect(statuses).toEqual([200, 200, 403]);
});

test("at the limit, the relay refuses every further call and reports it", async () => {
  const usage = { promptTokenCount: 100_000 };
  const api = await startApi(answerJson(modelAnswer("Hi", usage)));
  const relay = await startRelay(api.url, { limit: "0.14" });

  await (await relay.send(PLAIN, PROMPT)).text();
  // Nothing was stopped: the agent may have finished its work with this call.
  expect(relay.state()).toBe("working");

  const refused = await relay.send(PLAIN, PROMPT);
  expect(refused.status).toBe(403);
  expect(await refused.json()).toEqual({
    error: {
      code: 403,
      message: "The spend limit of this run is reached.",
      status: "PERMISSION_DENIED",
    },
  });
  expect(relay.state()).toBe("limit reached");
  expect(api.requests).toHaveLength(1);
});

test("parallel calls of sub-agents exceed the limit only by those already running", async () => {
  const waiting: (() => void)[] = [];
  const usage = { promptTokenCount: 100_000 };
  const api = await startApi((response) =>
    waiting.push(() => answerJson(modelAnswer("Hi", usage))(response)),
  );
  // Enough for one call and a part of the second.
  const relay = await startRelay(api.url, { limit: "0.16" });

  const running = [1, 2, 3].map(() => relay.send(PLAIN, PROMPT));
  await expect.poll(() => waiting.length).toBe(3);
  for (const answer of waiting) answer();
  const answers = await Promise.all(running);
  expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
  await Promise.all(answers.map((answer) => answer.text()));

  const later = [1, 2].map(() => relay.send(PLAIN, PROMPT));
  const refused = await Promise.all(later);
  expect(refused.map(({ status }) => status)).toEqual([403, 403]);
  expect(api.requests).toHaveLength(3);
});

/** Starts a relay whose first 8 calls, as many as may run at once, wait for `answer`. */
async function fillRelay({
  limit = "9.99",
  usage = SMALL_USAGE,
}: { limit?: string; usage?: Usage } = {}) {
  const waiting: ServerResponse[] = [];
  const api = await startApi((response) => waiting.push(response));
  const relay = await startRelay(api.url, { limit });
  const running = Array.from({ length: 8 }, () => relay.send(PLAIN, PROMPT));
  await expect.poll(() => waiting.length).toBe(8);
  return {
    api,
    relay,
    running,
    waiting,
    answer: (response: ServerResponse | undefined) => {
      if (response) answerJson(modelAnswer("Hi", usage))(response);
    },
  };
}

/** Time for the relay to get what was sent to it, or to pass on what it should not. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

test("at most 8 paid calls run at once, and the others follow one by one", async () => {
  const { api, relay, running, waiting, answer } = await fillRelay();

  const queued = [1, 2].map(() => relay.send(PLAIN, PROMPT));
  await settle();
  expect(api.requests).toHaveLength(8);
  // What costs nothing does not wait.
  api.answer = answerJson({ models: [] });
  expect((await relay.send("/v1beta/models")).status).toBe(200);
  api.answer = (response) => waiting.push(response);

  answer(waiting[0]);
  await expect.poll(() => waiting.length).toBe(9);
  await settle();
  expect(waiting).toHaveLength(9);

  for (const response of waiting.slice(1)) answer(response);
  await expect.poll(() => waiting.length).toBe(10);
  answer(waiting[9]);
  const answers = await Promise.all([...running, ...queued]);
  expect(answers.map(({ status }) => status)).toEqual(Array(10).fill(200));
});

test("a call that waited is refused if the limit was reached in the meantime", async () => {
  const { api, relay, running, waiting, answer } = await fillRelay({
    limit: "0.14",
    // 0.15 each
    usage: { promptTokenCount: 100_000 },
  });
  const queued = Array.from({ length: 20 }, () => relay.send(PLAIN, PROMPT));
  await settle();

  answer(waiting[0]);

  const refused = await Promise.all(queued);
  expect(refused.map(({ status }) => status)).toEqual(Array(20).fill(403));
  expect(await refused[0]?.text()).toContain("spend limit");
  expect(relay.state()).toBe("limit reached");
  expect(api.requests).toHaveLength(8);
  for (const response of waiting.slice(1)) answer(response);
  await Promise.all(running);
});

test("a caller that hangs up while it waits never reaches Google and makes room for the next", async () => {
  const { api, relay, running, waiting, answer } = await fillRelay();
  const agent = new AbortController();
  const gone = relay
    .send(
      PLAIN,
      { contents: [{ parts: [{ text: "Gone" }] }] },
      { signal: agent.signal },
    )
    .catch(() => "hung up");
  await settle();
  const next = relay.send(PLAIN, PROMPT);
  await settle();
  agent.abort();
  expect(await gone).toBe("hung up");
  await settle();

  // A single free place is enough for the next caller.
  answer(waiting[0]);
  await expect.poll(() => waiting.length).toBe(9);
  for (const response of waiting.slice(1)) answer(response);

  expect((await next).status).toBe(200);
  await Promise.all(running);
  expect(JSON.stringify(api.requests)).not.toContain("Gone");
  expect(relay.state()).toBe("working");
});

test("a caller that hangs up while its call runs keeps its place until the answer ends", async () => {
  const { api, relay, running, waiting, answer } = await fillRelay();
  // One of the 8 ends, and a caller that will hang up takes its place.
  answer(waiting[0]);
  await running[0];
  const agent = new AbortController();
  const gone = relay
    .send(PLAIN, PROMPT, { signal: agent.signal })
    .catch(() => "hung up");
  await expect.poll(() => waiting.length).toBe(9);
  const next = relay.send(PLAIN, PROMPT);
  agent.abort();
  expect(await gone).toBe("hung up");
  await settle();
  expect(api.requests).toHaveLength(9);

  answer(waiting[8]);
  await expect.poll(() => waiting.length).toBe(10);
  for (const response of [...waiting.slice(1, 8), waiting[9]]) answer(response);
  expect((await next).status).toBe(200);
  await Promise.all(running);
});

test("calls that Google refuses make room for those that wait", async () => {
  const { relay, running, waiting } = await fillRelay();
  const queued = [1, 2, 3].map(() => relay.send(PLAIN, PROMPT));
  await settle();

  for (const response of waiting.splice(0))
    answerJson({ error: {} }, 503)(response);
  await expect.poll(() => waiting.length).toBe(3);
  for (const response of waiting) answerJson({ error: {} }, 503)(response);

  const answers = await Promise.all([...running, ...queued]);
  expect(answers.map(({ status }) => status)).toEqual(Array(11).fill(503));
});

test("if a running call breaks off, those that wait are refused", async () => {
  const { api, relay, running, waiting } = await fillRelay();
  const queued = [1, 2, 3].map(() => relay.send(PLAIN, PROMPT));
  await settle();

  for (const response of waiting) response.destroy();

  const refused = await Promise.all(queued);
  expect(refused.map(({ status }) => status)).toEqual([403, 403, 403]);
  await Promise.all(running);
  expect(relay.state()).toBe("usage missing");
  expect(api.requests).toHaveLength(8);
});

test("an answer counts even if the agent hangs up", async () => {
  let finish: (() => void) | undefined;
  const api = await startApi((response) => {
    response.write(streamEvent(modelAnswer("Hel")));
    finish = () =>
      response.end(
        streamEvent(modelAnswer("lo", { promptTokenCount: 100_000 })),
      );
  });
  const relay = await startRelay(api.url, { limit: "0.14" });

  const agent = new AbortController();
  const response = await relay.send(STREAM, PROMPT, { signal: agent.signal });
  await response.body?.getReader().read();
  agent.abort();
  // Time for the relay to notice.
  await new Promise((resolve) => setTimeout(resolve, 100));
  finish?.();

  await expect
    .poll(async () => (await relay.send(PLAIN, PROMPT)).status)
    .toBe(403);
  expect(relay.state()).toBe("limit reached");
});

const brokenAnswers: [string, Parameters<typeof startApi>[0]][] = [
  ["a plain answer without usage", answerJson(modelAnswer("Hi"))],
  [
    "a stream without usage",
    (response) => response.end(streamEvent(modelAnswer("Hi"))),
  ],
  [
    "a usage without the input",
    answerJson(modelAnswer("Hi", { candidatesTokenCount: 5 })),
  ],
  [
    "a usage that is not a number",
    answerJson({
      ...modelAnswer("Hi"),
      usageMetadata: { promptTokenCount: 1, thoughtsTokenCount: "many" },
    }),
  ],
  ["an answer that is not JSON", (response) => response.end("Hi")],
  [
    // Its last usage, with the full costs, never arrived.
    "a stream that breaks off",
    (response) => {
      response.write(streamEvent(modelAnswer("Hi", SMALL_USAGE)));
      setTimeout(() => response.destroy(), 50);
    },
  ],
  [
    "a connection that breaks off before the answer",
    (response) => response.destroy(),
  ],
];
test.each(brokenAnswers)(
  "unknown costs end the run: %s",
  async (_name, answer) => {
    const api = await startApi(answer);
    const relay = await startRelay(api.url);

    await relay
      .send(STREAM, PROMPT)
      .then((response) => response.text())
      .catch(() => "broken off");
    expect(relay.state()).toBe("usage missing");

    const next = await relay.send(PLAIN, PROMPT);
    expect(next.status).toBe(403);
    expect(api.requests).toHaveLength(1);
    expect(relay.state()).toBe("usage missing");
  },
);

const badKey = (key: string) => ({
  error: { code: 400, message: `Bad key ${key}.`, status: "INVALID" },
});

test("an error of Google costs nothing and is passed on without the real key", async () => {
  const api = await startApi(answerJson(badKey(REAL_KEY), 400));
  const relay = await startRelay(api.url);

  const response = await relay.send(PLAIN, PROMPT);

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual(badKey("[model key removed]"));
  expect(relay.state()).toBe("working");
});

test("if Google is not reachable, the agent gets an error and may try again", async () => {
  // Nothing listens on this port.
  const relay = await startRelay("http://127.0.0.1:1");

  const response = await relay.send(PLAIN, PROMPT);

  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({
    error: { code: 502, status: "UNAVAILABLE" },
  });
  expect(relay.state()).toBe("working");
});

test("neither the key nor prompts, amounts or token counts appear in the output", async () => {
  const usage = { promptTokenCount: 123_457, candidatesTokenCount: 7654 };
  const api = await startApi(
    answerJson({ error: { message: `${REAL_KEY} Hello` } }, 500),
  );
  const relay = await startRelay(api.url, { limit: "0.23" });

  await (await relay.send(PLAIN, PROMPT)).text();
  api.answer = answerJson(modelAnswer("Answer text", usage));
  await (await relay.send(PLAIN, PROMPT)).text();
  // Text of the agent must not become a command to the runner either.
  await relay.send("/::error::Hello", PROMPT);
  await relay.send(`/v1beta/models/Hello:generateContent`, PROMPT);
  await relay.send(PLAIN, PROMPT);

  await expect.poll(relay.output).toContain("spend limit");
  const output = relay.output();
  // It does say what happened.
  expect(output).toContain(`generateContent with ${MODEL}: 200`);
  expect(output).toContain(`generateContent with ${MODEL}: 500`);
  for (const secret of [
    REAL_KEY,
    DUMMY_KEY,
    "Hello",
    "Answer text",
    "0.23",
    // 0.1851855 + 0.057405
    "0.24",
    "123457",
    "7654",
    "::",
  ])
    expect(output).not.toContain(secret);
});

test.each(["", "0", "-1.01", "Infinity", "a lot"])(
  "the relay does not start without a valid limit: '%s'",
  async (limit) => {
    await expect(startRelay("http://127.0.0.1:1", { limit })).rejects.toThrow(
      "FACTORY_SPEND_LIMIT_USD",
    );
  },
);

test("a relay that listens on all addresses reports the one that others can use", async () => {
  const api = await startApi(answerJson({ models: [] }));
  const relay = await startRelay(api.url, { host: "0.0.0.0" });

  expect(relay.address).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  expect(relay.address).not.toMatch(/^(0|127)\./);
  expect((await relay.send("/v1beta/models")).status).toBe(200);
});
