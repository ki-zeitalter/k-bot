// Architecture Scans on the code owner's Mac, from the label to the findings on GitHub.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import type { Finding, ScanResult } from "../architecture-scan/result.ts";
import type { RunView, State } from "../dashboard/view.ts";
import { createFactory, type Factory } from "./support/factory.ts";
import {
  APP,
  at,
  FINDING_LABEL,
  LABELLED_AT,
  MAC_LABEL,
  SCAN_LABEL,
  TRIGGER_LABEL,
  TRUSTED_AUTHOR,
  type Ticket,
} from "./support/github.ts";
import { startWatching } from "./support/watching.ts";

vi.setConfig({ testTimeout: 60_000 });

/** Looks like an access token of a Google login. */
const TOKEN = `ya29.${"a".repeat(40)}`;

const finding = (title: string, more: Partial<Finding> = {}): Finding => ({
  title,
  files: ["src/mission-runner/run.ts", "src/main.ts"],
  problem: "Each caller repeats the order of the calls.",
  solution: "One module owns the order.",
  benefits: "Tests need one call.",
  before: "Three callers, three orders.",
  after: "Three callers, one module.",
  acceptanceCriteria: ["The game behaves as before.", "No caller orders."],
  tests: "Through the Mission runner.",
  strength: "Strong",
  ...more,
});

function addTicket(
  factory: Factory,
  number: number,
  label = SCAN_LABEL,
  more: Partial<Ticket> = {},
) {
  factory.github.tickets.set(number, {
    number,
    title: "Look at the architecture",
    body: "Focus on large files.",
    triggers: [{ at: LABELLED_AT, by: TRUSTED_AUTHOR, label }],
    ...more,
  });
  factory.github.labels.set(number, ["ready-for-human", label]);
}

type Options = {
  ticket?: Partial<Ticket>;
  labels?: string[];
  scan?: Partial<ScanResult>;
  /** How `agy` ends, if not with success. */
  ending?: string;
  prepare?: (factory: Factory) => void;
  variables?: Record<string, string>;
};

/** Lets the program work until ticket 30 has lost its label. */
async function scan(options: Options = {}) {
  const factory = await createFactory();
  const { github } = factory;
  const result = { findings: [], leftOut: [], ...options.scan };
  factory.push({
    "fake-agy.json": JSON.stringify({ scan: result, ending: options.ending }),
  });
  addTicket(factory, 30, SCAN_LABEL, options.ticket);
  if (options.labels) github.labels.set(30, options.labels);
  options.prepare?.(factory);
  const branches = factory.branches();
  const program = await startWatching(factory, options.variables);
  await vi.waitUntil(() => !github.labels.get(30)?.includes(SCAN_LABEL), {
    timeout: 50_000,
  });
  // The label goes last, and then the program says how it ended.
  await vi.waitUntil(() => program.notifications() !== "", { timeout: 10_000 });

  expect(github.unknownRequests).toEqual([]);
  // Whatever the agent committed.
  expect(factory.branches()).toEqual(branches);
  expect(github.pullRequests).toEqual([]);
  const runs = join(program.home, "runs");
  const [run = ""] = existsSync(runs) ? readdirSync(runs) : [];
  return {
    factory,
    program,
    agentDir: join(runs, run, "run", "agent"),
    comments: github.comments.map(({ body }) => body),
    comment: github.comments.at(-1)?.body ?? "",
    /** The tickets that the factory created. */
    filed: [...github.tickets.values()].filter(({ author }) => author === APP),
    closedAs: github.tickets.get(30)?.closedAs,
  };
}

test("a labelled ticket with an instruction leads to findings, a comment and a closed ticket", async () => {
  const { factory, filed, comments, closedAs, agentDir, program } = await scan({
    scan: {
      findings: [
        finding("Give the order of the calls one home"),
        finding("Hide the clock", { strength: "Worth exploring" }),
      ],
      leftOut: [
        { title: "Merge the two loaders", reason: "ADR 0012 says no." },
      ],
    },
  });

  expect(readFileSync(join(agentDir, "input", "ticket.md"), "utf8")).toContain(
    "Focus on large files.",
  );
  expect(filed.map(({ number, title }) => [number, title])).toEqual([
    [31, "Give the order of the calls one home"],
    [32, "Hide the clock"],
  ]);
  expect(factory.github.labels.get(31)).toEqual([
    FINDING_LABEL,
    "needs-triage",
  ]);
  const body = filed[0]?.body ?? "";
  for (const text of [
    "Architecture Scan #30",
    "Strong",
    "src/mission-runner/run.ts",
    "src/main.ts",
    "Each caller repeats the order of the calls.",
    "One module owns the order.",
    "Tests need one call.",
    "Three callers, three orders.",
    "Three callers, one module.",
    "- [ ] The game behaves as before.",
    "- [ ] No caller orders.",
    "Through the Mission runner.",
  ])
    expect(body).toContain(text);
  expect(filed[1]?.body).toContain("Worth exploring");

  expect(comments).toHaveLength(1);
  expect(comments[0]).toMatch(/#31\b[^]*#32\b/);
  expect(comments[0]).toContain("Merge the two loaders");
  expect(comments[0]).toContain("ADR 0012 says no.");
  expect(closedAs).toBe("completed");
  expect(factory.github.labels.get(30)).toEqual(["ready-for-human"]);
  expect(factory.github.appTokens.at(-1)).toEqual({ issues: "write" });
  expect(program.notifications()).toBe(
    "Ticket #30 is done. Look at the architecture: 2 findings filed.\n",
  );
});

test("without an instruction and without findings, the scan says so and closes its ticket", async () => {
  const { filed, comments, closedAs, program } = await scan({
    ticket: { body: null },
  });

  expect(filed).toEqual([]);
  expect(comments).toHaveLength(1);
  expect(comments[0]).toContain("filed no findings");
  expect(closedAs).toBe("completed");
  expect(program.notifications()).toContain("No findings filed");
});

test("at most three findings are filed, in the agent's order and never speculative ones", async () => {
  const { filed, comment, closedAs } = await scan({
    scan: {
      findings: [
        finding("A guess", { strength: "Speculative" }),
        ...["One", "Two", "Three", "Four"].map((title) => finding(title)),
      ],
    },
  });

  expect(filed.map(({ title }) => title)).toEqual(["One", "Two", "Three"]);
  expect(comment).toMatch(/A guess: .*`Speculative`/);
  expect(comment).toMatch(/Four: .*at most 3/);
  expect(closedAs).toBe("completed");
});

test.each<[string, Options, string, string]>([
  [
    "uses up the quota",
    { ending: "quota reached" },
    "limit reached",
    "quota of the Google subscription",
  ],
  [
    "runs out of time",
    { ending: "hangs", variables: { FACTORY_TEST_AGENT_MINUTES: "0.05" } },
    "limit reached",
    "reached its time limit",
  ],
  ["fails", { ending: "status ERROR" }, "error", "reported an error"],
  [
    "leaves an invalid result",
    { ending: "invalid result" },
    "error",
    "result.findings is missing",
  ],
])(
  "a scan whose agent %s files nothing and leaves its ticket open",
  async (_, options, outcome, reason) => {
    const { filed, comments, closedAs, factory } = await scan({
      scan: { findings: [finding("Never seen")] },
      ...options,
    });

    expect(filed).toEqual([]);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain(`Outcome: **${outcome}**`);
    expect(comments[0]).toContain(reason);
    expect(comments[0]).toContain("does not try again by itself");
    // The command builds tickets and starts no scans.
    expect(comments[0]).not.toContain("run the command");
    expect(closedAs).toBeUndefined();
    expect(factory.github.labels.get(30)).toEqual(["ready-for-human"]);
  },
);

test.each<[string, Partial<ScanResult>]>([
  [
    "a finding",
    { findings: [finding("Fine"), finding("x", { after: TOKEN })] },
  ],
  [
    "a finding that would not be filed",
    { findings: [finding("x", { after: TOKEN, strength: "Speculative" })] },
  ],
  ["what was left out", { leftOut: [{ title: "x", reason: TOKEN }] }],
])("a credential in %s blocks the whole result", async (_, result) => {
  const { filed, comments, closedAs } = await scan({ scan: result });

  expect(filed).toEqual([]);
  expect(comments).toEqual([
    "The factory run was blocked.\n\nWritten by the factory task `scan` in a run on the code owner's Mac.\n",
  ]);
  expect(closedAs).toBeUndefined();
});

test("if GitHub refuses a finding, the comment names those already filed", async () => {
  const { factory, filed, comments, closedAs } = await scan({
    scan: { findings: [finding("One"), finding("Two"), finding("Three")] },
    prepare: ({ github }) => (github.ticketsLeft = 1),
  });

  expect(filed.map(({ title }) => title)).toEqual(["One"]);
  expect(comments).toHaveLength(1);
  expect(comments[0]).toContain("- #31\n");
  expect(comments[0]).not.toContain("#32");
  expect(comments[0]).toContain("Outcome: **error**");
  expect(closedAs).toBeUndefined();
  expect(factory.github.labels.get(30)).toEqual(["ready-for-human"]);
});

test.each<[string, Options, string]>([
  [
    "was written by somebody else",
    { ticket: { author: "stranger" } },
    "not written by a trusted author",
  ],
  [
    "is an Architecture Finding of the factory itself",
    { ticket: { author: APP }, labels: [FINDING_LABEL, SCAN_LABEL] },
    "not written by a trusted author",
  ],
  [
    "was edited by somebody else",
    { ticket: { edits: [{ at: at("11:00"), by: "stranger", body: "Mine." }] } },
    "body was not last edited by a trusted author",
  ],
  [
    "was edited after the label",
    {
      ticket: {
        edits: [{ at: at("12:30"), by: TRUSTED_AUTHOR, body: "Other." }],
      },
    },
    "it changed after the label was applied",
  ],
  [
    "was labelled by somebody else",
    {
      ticket: {
        triggers: [{ at: LABELLED_AT, by: "stranger", label: SCAN_LABEL }],
      },
    },
    `cannot be determined when a trusted author applied the label \`${SCAN_LABEL}\``,
  ],
  [
    "is for a run on GitHub, too",
    { labels: [SCAN_LABEL, TRIGGER_LABEL] },
    "a run on GitHub may be building it",
  ],
])("a scan's ticket that %s is refused", async (_, options, reason) => {
  const { comments, closedAs, agentDir, factory } = await scan(options);

  expect(comments).toHaveLength(1);
  expect(comments[0]).toContain("The factory refused this ticket");
  expect(comments[0]).toContain(reason);
  expect(existsSync(agentDir)).toBe(false);
  expect(closedAs).toBeUndefined();
  // That label belongs to the run there.
  expect(factory.github.labels.get(30)?.includes(TRIGGER_LABEL)).toBe(
    options.labels?.includes(TRIGGER_LABEL) ?? false,
  );
});

test("a ticket with both labels of the Mac is refused once, and neither starts a run later", async () => {
  const { factory, program, comments } = await scan({
    ticket: {
      triggers: [
        { at: at("11:00"), by: TRUSTED_AUTHOR, label: SCAN_LABEL },
        { at: LABELLED_AT, by: TRUSTED_AUTHOR, label: MAC_LABEL },
      ],
    },
    labels: [SCAN_LABEL, MAC_LABEL],
  });
  // Shows that the program went on and found nothing to do for the ticket.
  addTicket(factory, 40, MAC_LABEL, { title: "Make it jump" });
  await vi.waitUntil(() => program.notifications().includes("#40 is done"), {
    timeout: 50_000,
  });

  expect(comments).toHaveLength(1);
  expect(comments[0]).toContain("The factory refused this ticket");
  expect(factory.github.labels.get(30)).toEqual([]);
  expect(factory.github.comments).toHaveLength(1);
});

test("a scan that broke off is reported, and not started again", async () => {
  const { comments, agentDir, closedAs } = await scan({
    prepare: ({ baseEnv }) => {
      const folder = join(baseEnv.HOME, ".k-bot-factory", "started");
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "30"), LABELLED_AT);
    },
  });

  expect(comments).toHaveLength(1);
  expect(comments[0]).toContain("broke off");
  expect(existsSync(agentDir)).toBe(false);
  expect(closedAs).toBeUndefined();
});

test("text by the agent can mention nobody and close no ticket", async () => {
  const text = "Ask @somebody, who fixes #12.";
  const { filed, comment } = await scan({
    scan: {
      findings: [
        finding(text, {
          files: [text],
          problem: text,
          solution: text,
          benefits: text,
          before: text,
          after: text,
          acceptanceCriteria: [text],
          tests: text,
        }),
      ],
      leftOut: [{ title: text, reason: text }],
    },
  });

  for (const shown of [filed[0]?.title, filed[0]?.body, comment]) {
    expect(shown).toContain("somebody");
    expect(shown).not.toMatch(/@somebody|fixes #12/);
  }
});

test("a line for assets in a scan's ticket lets it spend nothing", async () => {
  const { agentDir, closedAs } = await scan({
    ticket: { body: "Assets: supply-crate" },
  });

  const run = JSON.parse(
    readFileSync(join(agentDir, "..", "run.json"), "utf8"),
  );
  expect(run.assets).toEqual([]);
  expect(closedAs).toBe("completed");
});

test("builds and scans that wait run one after the other, the oldest ticket first", async () => {
  const factory = await createFactory();
  addTicket(factory, 30, MAC_LABEL);
  addTicket(factory, 31);
  addTicket(factory, 32, MAC_LABEL);
  const { output, notifications } = await startWatching(factory);
  await vi.waitUntil(() => notifications().includes("#32 is done"), {
    timeout: 50_000,
  });

  const steps = [...output().matchAll(/#(3\d)(?: is (done)|\. Log)/g)];
  expect(
    steps.map(([, ticket, done]) => `${ticket} ${done ?? "starts"}`),
  ).toEqual([
    "30 starts",
    "30 done",
    "31 starts",
    "31 done",
    "32 starts",
    "32 done",
  ]);
  expect(factory.github.pullRequests.map(({ head }) => head)).toEqual([
    "factory/30",
    "factory/32",
  ]);
  expect(factory.github.tickets.get(31)?.closedAs).toBe("completed");
});

test("the dashboard shows a scan and the findings it has filed", async () => {
  const { program } = await scan({ scan: { findings: [finding("One")] } });
  const port = /http:\/\/localhost:(\d+)/.exec(program.output())?.[1];
  const ask = async (path: string) =>
    JSON.parse(
      await (await fetch(`http://127.0.0.1:${port}/api/${path}`)).text(),
    );

  const state: State = await ask("state");
  expect(state.runs).toHaveLength(1);
  expect(state.runs[0]).toMatchObject({
    kind: "scan",
    ticket: 30,
    status: "1 finding filed",
    tone: "good",
    findings: ["https://github.com/ki-zeitalter/k-bot/issues/31"],
  });
  const { stages }: RunView = await ask(`runs/${state.runs[0]?.id}`);
  expect(stages.map(({ name, state: how }) => `${name}: ${how}`)).toEqual([
    "Prepare: done",
    "Agent: done",
    "Publish: done",
  ]);
});
