// The dashboard of the factory on the code owner's Mac: what it says about runs, and who may ask it.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test, vi } from "vitest";
import type { RunView, State } from "../dashboard/view.ts";
import type { AgentRun } from "../run-files.ts";
import type { RunRecord } from "../run-log.ts";
import { createFactory } from "./support/factory.ts";
import {
  LABELLED_AT,
  MAC_IMPLEMENT_LABEL,
  TRUSTED_AUTHOR,
} from "./support/github.ts";
import { createMac, start } from "./support/mac.ts";

const WATCH = fileURLToPath(new URL("../watch-tickets.ts", import.meta.url));
const SERVER = fileURLToPath(
  new URL("../dashboard/server.ts", import.meta.url),
);

const ID = "30-2026-12-30T07-40-59-371Z";
const STARTED = "2026-12-30T07:40:59.371Z";
const TOKEN = `ya29.${"a".repeat(40)}`;

/** Asks the dashboard whose address is in the output of a program. */
async function connect(output: () => string) {
  const find = () => /http:\/\/localhost:(\d+)/.exec(output())?.[1];
  await vi.waitUntil(find, { timeout: 20_000 });
  const url = `http://127.0.0.1:${find()}`;
  const json = async (path: string) =>
    JSON.parse(await (await fetch(`${url}${path}`)).text());
  return {
    url,
    state: (): Promise<State> => json("/api/state"),
    run: (id: string): Promise<RunView> => json(`/api/runs/${id}`),
    log: async (id: string) =>
      (await fetch(`${url}/api/runs/${id}/log`)).text(),
  };
}

type Files = {
  record?: Partial<RunRecord>;
  /** Lines of the log, a second apart. */
  log?: string[];
  agentRun?: AgentRun;
  transcript?: object[];
};

/** A home folder with runs, and the dashboard for it. */
async function openDashboard(runs: Record<string, Files>) {
  const home = mkdtempSync(join(tmpdir(), "dashboard-test-"));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const factory = join(home, ".k-bot-factory");
  const write = (path: string, text: string) => {
    const file = join(factory, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  for (const [id, { record, log, agentRun, transcript }] of Object.entries(
    runs,
  )) {
    const folder = `runs/${id}`;
    mkdirSync(join(factory, folder), { recursive: true });
    if (record)
      write(
        `${folder}/record.json`,
        JSON.stringify({
          ticket: 30,
          title: "Make it jump",
          pid: process.pid,
          startedAt: STARTED,
          ...record,
        } satisfies RunRecord),
      );
    if (log)
      write(
        `${folder}/log.jsonl`,
        log
          .map((line, index) => {
            const at = new Date(Date.parse(STARTED) + index * 1000);
            return `${JSON.stringify({ at: at.toISOString(), line })}\n`;
          })
          .join(""),
      );
    if (agentRun)
      write(`${folder}/run/agent-run.json`, JSON.stringify(agentRun));
    if (transcript)
      write(
        `${folder}/run/agent/output/transcript.txt`,
        transcript.map((event) => `${JSON.stringify(event)}\n`).join(""),
      );
  }
  const program = start(SERVER, [], {
    PATH: process.env["PATH"] ?? "",
    HOME: home,
    FACTORY_AGENT: "gemini-login",
    FACTORY_TEST_DASHBOARD_PORT: "0",
  });
  onTestFinished(program.stop);
  return { ...(await connect(program.output)), ...program, factory, write };
}

const update = (step_index: number, content: object) => ({
  event: "step_update",
  step_update: { conversation_id: "one", step_index, ...content },
});
const command = (index: number, state: string, info: object = {}) =>
  update(index, {
    state,
    step_type: "tool",
    tool_name: "run_command",
    tool_info: { parameters: { CommandLine: "npm test" }, ...info },
  });
const say = (index: number, text_delta: string) =>
  update(index, { state: "ACTIVE", step_type: "agent_response", text_delta });

const subAgents = (index: number, state: string) =>
  update(index, {
    state,
    step_type: "subagent",
    tool_name: "invoke_subagent",
    subagent_info: { subagents: [{ role: "Standards" }, { role: "Spec" }] },
  });

const WORKING = ["Stage: Prepare", "Step: Reading the ticket", "Stage: Agent"];

test("a labelled ticket can be followed from the label to the PR", async () => {
  const factory = await createFactory();
  factory.github.tickets.set(30, {
    number: 30,
    title: "Make it jump",
    body: "Pressing space makes the object jump.",
    triggers: [
      { at: LABELLED_AT, by: TRUSTED_AUTHOR, label: MAC_IMPLEMENT_LABEL },
    ],
  });
  factory.github.labels.set(30, [MAC_IMPLEMENT_LABEL]);
  const home = join(factory.baseEnv.HOME, ".k-bot-factory");
  const clone = join(home, "main");
  execFileSync("git", ["clone", "--quiet", factory.remote, clone]);
  const program = start(WATCH, ["run"], {
    ...(await createMac(factory)),
    FACTORY_TEST_REPO: clone,
    FACTORY_TEST_POLL_MS: "100",
    FACTORY_TEST_DASHBOARD_PORT: "0",
  });
  onTestFinished(program.stop);
  const dashboard = await connect(program.output);
  const seen = new Set<string | undefined>();
  await vi.waitUntil(
    async () => {
      const { runs } = await dashboard.state();
      seen.add(runs[0]?.status);
      return runs[0]?.status === "PR ready";
    },
    { timeout: 50_000, interval: 50 },
  );

  expect(seen).toContain("Agent working");
  const { runs, service } = await dashboard.state();
  expect(service.waiting).toEqual([]);
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({ ticket: 30, title: "Make it jump" });
  expect(runs[0]?.pullRequest).toMatch(/\/pull\/\d+$/);
  const { stages } = await dashboard.run(runs[0]?.id ?? "");
  expect(stages.map(({ name, state }) => `${name}: ${state}`)).toEqual([
    "Prepare: done",
    "Agent: done",
    "Checks: done",
    "Publish: done",
  ]);
  const [, agent, checks] = stages;
  expect(agent?.steps).toContainEqual(
    expect.objectContaining({ kind: "command", text: "env", state: "done" }),
  );
  expect(agent?.steps).toContainEqual(
    expect.objectContaining({
      kind: "message",
      // From the two parts in which it was written.
      text: expect.stringContaining("total_tokens: 777006 so far."),
    }),
  );
  expect(checks?.steps.map(({ text }) => text)).toContain("`check:all`");

  // It ends together with the service.
  program.child.kill();
  await program.ended;
  await vi.waitUntil(
    () =>
      fetch(dashboard.url).then(
        () => false,
        () => true,
      ),
    { timeout: 10_000 },
  );
});

test("what the agent does can be seen while it works", async () => {
  const { run, state, write } = await openDashboard({
    [ID]: {
      record: {},
      log: WORKING,
      transcript: [
        say(1, "I look at "),
        say(1, "the tests."),
        command(2, "ACTIVE"),
      ],
    },
  });
  // This test itself is the program that works on the run.
  write("lock", String(process.pid));

  expect((await state()).runs[0]).toMatchObject({
    status: "Agent working",
    tone: "running",
  });
  const { stages, lastSign } = await run(ID);
  expect(lastSign).toBeDefined();
  expect(stages.map((stage) => stage.state)).toEqual([
    "done",
    "running",
    "waiting",
    "waiting",
  ]);
  expect(stages[1]?.steps).toEqual([
    { kind: "message", text: "I look at the tests.", state: "done" },
    { kind: "command", text: "npm test", state: "running", output: "" },
  ]);
});

test("sub-agents are shown with their roles", async () => {
  const { run } = await openDashboard({
    [ID]: {
      record: { end: "published" },
      log: WORKING,
      transcript: [subAgents(1, "ACTIVE"), subAgents(1, "DONE")],
    },
  });

  expect((await run(ID)).stages[1]?.steps).toEqual([
    { kind: "tool", text: "Sub-agents: Standards, Spec", state: "done" },
  ]);
});

test("a run that was seen before it had written anything is shown once it has", async () => {
  const startedAt = new Date().toISOString();
  const id = `30-${startedAt.replaceAll(/[:.]/g, "-")}`;
  const { state, write } = await openDashboard({ [id]: {} });
  write("lock", String(process.pid));
  expect((await state()).runs).toEqual([]);

  const record = { ticket: 30, title: "Jump", pid: process.pid, startedAt };
  write(`runs/${id}/record.json`, JSON.stringify(record));
  expect((await state()).runs).toMatchObject([{ status: "Preparing" }]);
});

test("a command that failed is marked, with its output", async () => {
  const { run } = await openDashboard({
    [ID]: {
      record: { end: "published" },
      log: WORKING,
      transcript: [
        command(1, "DONE", {
          output: "Command exited with code 1.\n\nCommand output:\nOne failed",
        }),
        command(2, "DONE", {
          output: "Command exited with code 0.\n\nCommand output:\r\nFine",
        }),
      ],
    },
  });

  const steps = (await run(ID)).stages[1]?.steps;
  expect(steps?.map((step) => step.state)).toEqual(["failed", "done"]);
  expect(steps?.[0]?.output).toContain("One failed");
  expect(steps?.[1]?.output).toBe("Fine");
});

test.each<[string, Files, Partial<RunView>]>([
  [
    "was killed",
    { record: { pid: 1 }, log: WORKING },
    { status: "Broke off", tone: "bad" },
  ],
  [
    "reached a limit",
    {
      record: { end: "published" },
      log: WORKING,
      agentRun: { outcome: "limit reached", reason: "The quota is used up." },
    },
    { status: "Limit reached", reason: "The quota is used up." },
  ],
  [
    "failed a check",
    {
      record: { end: "published" },
      log: [...WORKING, "Stage: Checks", "Check: `check:all`", "| 1 failed"],
      agentRun: {
        outcome: "failed checks",
        failedChecks: [{ name: "`check:all`", problem: "failed" }],
      },
    },
    { status: "Checks failed", reason: "`check:all`: failed" },
  ],
  ["was refused", { record: { end: "refused" } }, { status: "Refused" }],
  [
    "is older than the dashboard",
    { agentRun: { outcome: "error", reason: "No outcome." } },
    { status: "Error", reason: "No outcome.", startedAt: STARTED },
  ],
])("a run that %s says so", async (_, files, expected) => {
  const { run, state } = await openDashboard({ [ID]: files });

  expect((await state()).runs[0]).toMatchObject(expected);
  expect(await run(ID)).toMatchObject(expected);
});

test("a check that failed is marked in its stage", async () => {
  const { run } = await openDashboard({
    [ID]: {
      record: { end: "published" },
      log: [...WORKING, "Stage: Checks", "Check: One", "Check: Two", "| Why"],
      agentRun: {
        outcome: "failed checks",
        failedChecks: [{ name: "Two", problem: "failed" }],
      },
    },
  });

  const checks = (await run(ID)).stages[2];
  expect(checks?.state).toBe("failed");
  expect(checks?.steps).toMatchObject([
    { text: "One", state: "done", seconds: 1 },
    { text: "Two", state: "failed", output: "Why\n" },
  ]);
});

test("an attempt that could not start is no run, but tells the quota and the reason", async () => {
  const { state, write } = await openDashboard({
    [ID]: {
      record: { end: "not started" },
      log: [
        "Stage: Prepare",
        "| Gemini Models\tWeekly Limit Remaining\t71%\t2027-01-04",
        "| Gemini Models   Five Hour Limit Remaining   0%   2026-12-30",
      ],
    },
  });
  write("logs/30-x.log", "Something\n\nThe quota is used up.\n");
  write(
    "status.json",
    JSON.stringify({
      waiting: [{ number: 30, title: "Make it jump" }],
      problem: { text: "Not built.", log: "30-x.log", retryAt: STARTED },
    }),
  );

  const { runs, quota, service } = await state();
  expect(runs).toEqual([]);
  expect(quota).toEqual({
    at: STARTED,
    limits: [
      { name: "Weekly Limit", left: "71%" },
      { name: "Five Hour Limit", left: "0%" },
    ],
  });
  expect(service.problemLog).toBe("Something\nThe quota is used up.");
});

test("a copy of the Google login is never shown", async () => {
  const { url, log } = await openDashboard({
    [ID]: {
      record: { end: "published", title: TOKEN },
      log: [...WORKING, `| ${TOKEN}`],
      transcript: [
        // In two parts, as `agy` may write it.
        say(1, TOKEN.slice(0, 20)),
        say(1, TOKEN.slice(20)),
        command(2, "DONE", { output: TOKEN }),
      ],
    },
  });

  const answers = [
    await (await fetch(`${url}/api/state`)).text(),
    await (await fetch(`${url}/api/runs/${ID}`)).text(),
    await log(ID),
  ];
  for (const answer of answers) {
    expect(answer).toContain("[login removed]");
    expect(answer).not.toContain("aaaa");
  }
});

test("a link that the agent put in the place of the transcript is not followed", async () => {
  const { factory, run, write } = await openDashboard({
    [ID]: { record: { end: "published" }, log: WORKING },
  });
  write("secret", `${JSON.stringify(say(1, "A secret."))}\n`);
  const output = join(factory, "runs", ID, "run/agent/output");
  mkdirSync(output, { recursive: true });
  symlinkSync(join(factory, "secret"), join(output, "transcript.txt"));

  expect(JSON.stringify(await run(ID))).not.toContain("A secret.");
});

test("only this Mac's own page gets answers, and nothing can be changed", async () => {
  const { url, factory } = await openDashboard({
    [ID]: { record: { end: "published" } },
  });
  writeFileSync(join(factory, "record.json"), "{}");

  // `fetch` does not let anybody choose this header.
  const askAs = (host: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      request(`${url}/api/state`, { headers: { host } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      })
        .on("error", reject)
        .end();
    });
  expect(await askAs("evil.example:4747")).toBe(403);
  expect(await askAs("localhost:4747")).toBe(200);

  const page = await fetch(url);
  expect(page.headers.get("content-security-policy")).toContain(
    "default-src 'none'",
  );
  expect(page.headers.get("access-control-allow-origin")).toBeNull();
  expect((await fetch(url, { method: "POST" })).status).toBe(405);
  for (const path of ["/api/runs/..", "/api/runs/%2e%2e/log", "/server.ts"])
    expect((await fetch(`${url}${path}`)).status).toBe(404);
});
