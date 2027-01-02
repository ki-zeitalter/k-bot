// A whole Architecture Scan on the code owner's Mac, with findings that a test chooses.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import type { Finding, ScanResult } from "../../architecture-scan/result.ts";
import { createFactory, type Factory } from "./factory.ts";
import {
  APP,
  LABELLED_AT,
  SCAN_LABEL,
  TRUSTED_AUTHOR,
  type Ticket,
} from "./github.ts";
import type { Telegram } from "./telegram.ts";
import { startWatching } from "./watching.ts";

export const finding = (
  title: string,
  more: Partial<Finding> = {},
): Finding => ({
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
  oldFinding: "",
  interactiveOnly: [],
  laterSteps: [],
  ...more,
});

export function addTicket(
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

export type Options = {
  ticket?: Partial<Ticket>;
  labels?: string[];
  scan?: Partial<ScanResult>;
  /** How `agy` ends, if not with success. */
  ending?: string;
  prepare?: (factory: Factory) => void;
  variables?: Record<string, string>;
  telegram?: Telegram;
};

/** Lets the program work until ticket 30 has lost its label. */
export async function scan(options: Options = {}) {
  const factory = await createFactory();
  const { github } = factory;
  const result = {
    findings: [],
    leftOut: [],
    adrSuggestions: [],
    ...options.scan,
  };
  factory.push({
    "fake-agy.json": JSON.stringify({ scan: result, ending: options.ending }),
  });
  addTicket(factory, 30, SCAN_LABEL, options.ticket);
  if (options.labels) github.labels.set(30, options.labels);
  options.prepare?.(factory);
  const branches = factory.branches();
  const program = await startWatching(
    factory,
    options.variables,
    options.telegram,
  );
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
    /** The folder of the run on the Mac. */
    runDir: join(runs, run),
    agentDir: join(runs, run, "run", "agent"),
    comments: github.comments.map(({ body }) => body),
    comment: github.comments.at(-1)?.body ?? "",
    /** The tickets that the factory created. */
    filed: [...github.tickets.values()].filter(({ author }) => author === APP),
    closedAs: github.tickets.get(30)?.closedAs,
  };
}
