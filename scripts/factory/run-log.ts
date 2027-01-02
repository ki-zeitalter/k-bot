// What a run on the code owner's Mac writes down about itself in its folder, for the dashboard. The
// container cannot see these files.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { MAC_HOME } from "./mac-lock.ts";
import { replaceFile } from "./replace-file.ts";
import type { RunKind } from "./run-files.ts";

/** Has a folder for each run, named `<ticket>-<time>`. */
export const RUNS = join(MAC_HOME, "runs");

export const STAGES = ["Prepare", "Agent", "Checks", "Publish"] as const;
export type StageName = (typeof STAGES)[number];

/** How a run ended. What the agent achieved is in the `AgentRun`. */
export type RunEnd =
  /** The agent has not worked, and the ticket still waits. */
  | "not started"
  | "refused"
  | "cancelled"
  | "broke off"
  | "not published"
  /** A credential was in the result, so nothing of it was published. */
  | "blocked"
  | "published";

export type RunRecord = {
  ticket: number;
  /** Missing for runs from before there were scans. */
  kind?: RunKind;
  title?: string;
  /** Of the program that works on the run. */
  pid: number;
  startedAt: string;
  endedAt?: string;
  /** Missing while the run is going on, and if it was killed. */
  end?: RunEnd;
};

/** A line of the log. The factory's own lines `Stage: …`, `Step: …` and `Check: …` divide it. */
export type LogLine = { at: string; line: string };

const recordFile = (folder: string) => join(folder, "record.json");
const logFile = (folder: string) => join(folder, "log.jsonl");

/** Missing for runs from before there were records. */
export function readRecord(folder: string): RunRecord | undefined {
  if (!existsSync(recordFile(folder))) return undefined;
  const record: RunRecord = JSON.parse(
    readFileSync(recordFile(folder), "utf8"),
  );
  return record;
}

export function readLog(folder: string): LogLine[] {
  if (!existsSync(logFile(folder))) return [];
  const lines = readFileSync(logFile(folder), "utf8").split("\n");
  // The last one is empty, or was not finished.
  return lines.slice(0, -1).map((line): LogLine => JSON.parse(line));
}

export type RunLog = ReturnType<typeof createRunLog>;

export function createRunLog(folder: string, ticket: number, kind: RunKind) {
  let record: RunRecord = {
    ticket,
    kind,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  };
  const update = (more: Partial<RunRecord>) => {
    record = { ...record, ...more };
    replaceFile(recordFile(folder), JSON.stringify(record));
  };
  const add = (line: string) =>
    appendFileSync(
      logFile(folder),
      `${JSON.stringify({ at: new Date().toISOString(), line } satisfies LogLine)}\n`,
    );
  update({});
  return {
    add,
    /** Shows a line and keeps it. */
    say(line: string): void {
      console.log(line);
      add(line);
    },
    /** Shows a program's output and keeps it. */
    copy(from: Readable, to: Writable): void {
      createInterface({ input: from, crlfDelay: Infinity }).on(
        "line",
        (line) => {
          to.write(`${line}\n`);
          add(line);
        },
      );
    },
    setTitle: (title: string) => update({ title }),
    /** Only the first end counts. */
    end(end: RunEnd): void {
      if (!record.end) update({ end, endedAt: new Date().toISOString() });
    },
  };
}
