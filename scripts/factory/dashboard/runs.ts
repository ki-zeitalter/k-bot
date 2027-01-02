// Reads the runs on this Mac from their folders. Everything that comes from the container, such as the
// transcript and the agent's report, is untrusted.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isRegularFileIn } from "../container-files.ts";
import { readSteps } from "../agents/gemini/steps.ts";
import { runningPid } from "../mac-lock.ts";
import type { AgentRun, Run, RunKind } from "../run-files.ts";
import {
  readLog,
  readRecord,
  RUNS,
  STAGES,
  type LogLine,
  type RunEnd,
  type RunRecord,
  type StageName,
} from "../run-log.ts";
import { LOGS } from "../service-status.ts";
import type { Quota, RunSummary, RunView, Stage, Step } from "./view.ts";

export const ticketUrl = (ticket: number) =>
  `https://github.com/ki-zeitalter/k-bot/issues/${ticket}`;

/** Of a ticket's number and a time such as `2026-12-30T07-40-59-371Z`. */
const NAME =
  /^([1-9]\d*)-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z(?:\.log)?$/;

/** The files of a run; the same as `runFiles`, which works only for the program's own run. */
function filesOf(folder: string) {
  const agentDir = join(folder, "run", "agent");
  return {
    run: join(folder, "run", "run.json"),
    agentRun: join(folder, "run", "agent-run.json"),
    agentDir,
    ticket: join(agentDir, "input", "ticket.md"),
    transcript: join(agentDir, "output", "transcript.txt"),
  };
}

function parseName(name: string): { ticket: number; time: string } | undefined {
  const [, ticket, hour, minute, second, ms] = NAME.exec(name) ?? [];
  if (!ticket) return undefined;
  return { ticket: Number(ticket), time: `${hour}:${minute}:${second}.${ms}Z` };
}

function readJson(file: string): ReturnType<typeof JSON.parse> {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // It is not there, or a stage was stopped while it wrote the file.
    return undefined;
  }
}

/** A file that the container could write, or nothing if it is not a plain file. */
function readAgentFile(folder: string, file: string): string | undefined {
  return isRegularFileIn(filesOf(folder).agentDir, file)
    ? readFileSync(file, "utf8")
    : undefined;
}

/** The output of a run from before runs kept their own: that of the service, started just before. */
function readOldLog(ticket: number, startedAt: string): LogLine[] {
  if (!existsSync(LOGS)) return [];
  const started = Date.parse(startedAt);
  const name = readdirSync(LOGS).find((file) => {
    const log = parseName(file);
    const age = started - Date.parse(log?.time ?? "");
    return log?.ticket === ticket && age >= 0 && age < 60_000;
  });
  if (!name) return [];
  return readFileSync(join(LOGS, name), "utf8")
    .split("\n")
    .map((line) => ({ at: startedAt, line }));
}

/** A record for a run from before there were records. */
function reconstructRecord(
  folder: string,
  { ticket, time }: { ticket: number; time: string },
): RunRecord {
  const files = filesOf(folder);
  const run: Run | undefined = readJson(files.run);
  const refused = (run?.refusals.length ?? 0) > 0;
  let end: RunEnd = "not started";
  if (refused) end = "refused";
  else if (existsSync(files.agentRun)) end = "published";
  else if (existsSync(files.transcript)) end = "broke off";
  const title = /^# (.*)/.exec(readAgentFile(folder, files.ticket) ?? "")?.[1];
  return { ticket, pid: 0, startedAt: time, end, ...(title && { title }) };
}

/** Everything that is known about a run. */
type Facts = {
  id: string;
  folder: string;
  record: RunRecord;
  isRunning: boolean;
  /** Whether nothing about it changes any more. */
  isFinal: boolean;
  log: LogLine[];
  agentRun: AgentRun | undefined;
};

/** A run writes its record much sooner. */
const NEW_MS = 60_000;

function readFacts(id: string): Facts | undefined {
  const name = parseName(id);
  const folder = join(RUNS, id);
  if (!name || !existsSync(folder)) return undefined;
  // In this order: a program that has ended by now has already written down how the run ended.
  const running = runningPid();
  const record = readRecord(folder);
  const isRunning =
    record !== undefined && !record.end && record.pid === running;
  const log = readLog(folder);
  return {
    id,
    folder,
    record: record ?? reconstructRecord(folder, name),
    isRunning,
    // Without a record, it is old, or has just got its folder.
    isFinal: record
      ? record.end !== undefined
      : Date.now() - Date.parse(name.time) > NEW_MS,
    log: record ? log : readOldLog(name.ticket, name.time),
    agentRun: readJson(filesOf(folder).agentRun),
  };
}

const kindOf = ({ record }: Facts): RunKind => record.kind ?? "implement";

const hasStage = ({ log }: Facts, stage: StageName) =>
  log.some(({ line }) => line === `Stage: ${stage}`);

/** How it ended, also if it was killed before it could write that down. */
function endOf(facts: Facts): RunEnd | undefined {
  if (facts.isRunning) return undefined;
  return (
    facts.record.end ?? (hasStage(facts, "Agent") ? "broke off" : "not started")
  );
}

const RUNNING: Record<StageName, string> = {
  Prepare: "Preparing",
  Agent: "Agent working",
  Checks: "Checking",
  Publish: "Publishing",
};

type Status = Pick<RunSummary, "status" | "tone" | "reason" | "pullRequest">;

const ON_TICKET = "The comment on the ticket says more.";

const ENDS: Record<Exclude<RunEnd, "published">, Status> = {
  "not started": {
    status: "Not started",
    tone: "warning",
    reason: "The agent has not worked. The log says why.",
  },
  refused: { status: "Refused", tone: "warning", reason: ON_TICKET },
  cancelled: {
    status: "Cancelled",
    tone: "warning",
    reason: "Nothing was published.",
  },
  "broke off": {
    status: "Broke off",
    tone: "bad",
    reason: "The Mac was switched off, or the run was ended from outside.",
  },
  "not published": {
    status: "Not published",
    tone: "bad",
    reason: "The result could not be published. The log says why.",
  },
  blocked: {
    status: "Blocked",
    tone: "bad",
    reason:
      "A credential was in the result, so nothing of it was published. The log says which one and what to do.",
  },
};

/** For a run that has published a comment and no PR. */
function describeOutcome(
  agentRun: AgentRun | undefined,
  findings: string[],
): Status {
  switch (agentRun?.outcome) {
    case "limit reached":
      return {
        status: "Limit reached",
        tone: "warning",
        reason: agentRun.reason,
      };
    case "error":
      return { status: "Error", tone: "bad", reason: agentRun.reason };
    case "failed checks":
      return {
        status: "Checks failed",
        tone: "bad",
        reason: agentRun.failedChecks
          .map(({ name, problem }) => `${name}: ${problem}`)
          .join("\n"),
      };
    case "scanned": {
      const { length } = findings;
      return {
        status: `${length || "No"} ${length === 1 ? "Architecture Finding" : "Architecture Findings"} filed`,
        tone: "good",
        ...(length === 0 && { reason: ON_TICKET }),
      };
    }
    case "gave up":
      return { status: "Agent gave up", tone: "warning", reason: ON_TICKET };
    default:
      return { status: "No PR", tone: "bad", reason: ON_TICKET };
  }
}

/**
 * The addresses of what a run has published. The factory writes these lines itself; the bar at the start
 * of lines marks those of others.
 */
const findPublished = ({ log }: Facts, verb: "Opened" | "Filed"): string[] =>
  log.flatMap(({ line }) => {
    const [, word, url] =
      /^(Opened|Filed) (https:\/\/github\.com\/\S+)$/.exec(line) ?? [];
    return word === verb && url ? [url] : [];
  });

function describeStatus(facts: Facts): Status {
  const end = endOf(facts);
  if (!end) {
    const stage = STAGES.findLast((name) => hasStage(facts, name)) ?? "Prepare";
    return { status: RUNNING[stage], tone: "running" };
  }
  // Also if something failed after that, such as removing the label.
  const [pullRequest] = findPublished(facts, "Opened");
  if (pullRequest) return { status: "PR ready", tone: "good", pullRequest };
  return end === "published"
    ? describeOutcome(facts.agentRun, findPublished(facts, "Filed"))
    : ENDS[end];
}

function summarize(facts: Facts): RunSummary {
  const { ticket, title, startedAt, endedAt } = facts.record;
  // Also if publishing failed after some of them.
  const findings = findPublished(facts, "Filed");
  return {
    id: facts.id,
    kind: kindOf(facts),
    ticket,
    title: title ?? `Ticket #${ticket}`,
    ticketUrl: ticketUrl(ticket),
    startedAt,
    ...(endedAt && { endedAt }),
    ...describeStatus(facts),
    ...(findings.length > 0 && { findings }),
  };
}

const secondsBetween = (from: string, to: string) =>
  Math.max(0, (Date.parse(to) - Date.parse(from)) / 1000);

type LoggedStage = {
  startedAt: string;
  endedAt?: string;
  steps: (Step & { startedAt: string })[];
};

/** The stages that the log has reached, with the output of each step. */
function readStages(facts: Facts): Map<StageName, LoggedStage> {
  const stages = new Map<StageName, LoggedStage>();
  let stage: LoggedStage | undefined;
  let step: LoggedStage["steps"][number] | undefined;
  const endStep = (at: string) => {
    if (step) step.seconds = secondsBetween(step.startedAt, at);
    step = undefined;
  };
  for (const { at, line } of facts.log) {
    const [, marker, name = ""] = /^(Stage|Step|Check): (.*)$/.exec(line) ?? [];
    const stageName = STAGES.find((known) => known === name);
    if (marker === "Stage" && stageName) {
      endStep(at);
      if (stage) stage.endedAt = at;
      stage = { startedAt: at, steps: [] };
      stages.set(stageName, stage);
    } else if (stage && marker) {
      endStep(at);
      step = { kind: "check", text: name, state: "done", startedAt: at };
      stage.steps.push(step);
    } else if (stage) {
      if (!step) {
        step = { kind: "note", text: "Output", state: "done", startedAt: at };
        stage.steps.push(step);
      }
      step.output = `${step.output ?? ""}${line.replace(/^\| /, "")}\n`;
    }
  }
  const { endedAt } = facts.record;
  if (endedAt) {
    endStep(endedAt);
    if (stage) stage.endedAt = endedAt;
  } else if (step && facts.isRunning) step.state = "running";
  return stages;
}

const FAILED_AGENT = new Set(["gave up", "limit reached", "error"]);

/** Whether a stage has failed that took place. */
function hasFailed(name: StageName, facts: Facts): boolean {
  const end = endOf(facts);
  const outcome = facts.agentRun?.outcome ?? "";
  const failures: Record<StageName, boolean> = {
    Prepare: end === "refused" || end === "not started",
    Agent: FAILED_AGENT.has(outcome),
    Checks: outcome === "failed checks",
    Publish: end === "not published" || end === "blocked",
  };
  return failures[name];
}

/** Whether a run without stages in its log, because it is older than them, had this one. */
function hadStage(name: StageName, { record, agentRun }: Facts): boolean {
  if (name === "Prepare") return true;
  if (name === "Agent") return record.end !== "refused";
  if (name === "Checks")
    return ["done", "failed checks"].includes(agentRun?.outcome ?? "");
  return record.end !== "broke off";
}

function stateOf(
  name: StageName,
  facts: Facts,
  logged: Map<StageName, LoggedStage>,
): Stage["state"] {
  const stage = logged.get(name);
  const tookPlace = logged.size === 0 ? hadStage(name, facts) : stage;
  if (!tookPlace) return facts.isRunning ? "waiting" : "skipped";
  if (facts.isRunning && !stage?.endedAt) return "running";
  if (hasFailed(name, facts)) return "failed";
  // It was the last one of a run that did not get to its end.
  const isLast = [...logged.keys()].at(-1) === name;
  return isLast && ["broke off", "cancelled"].includes(endOf(facts) ?? "")
    ? "failed"
    : "done";
}

/** Marks what the factory knows to have failed, and leaves out what says nothing. */
function finishSteps(
  { steps }: LoggedStage,
  { agentRun }: Facts,
  state: Stage["state"],
  name: StageName,
): Step[] {
  const failedChecks = new Set(
    agentRun?.outcome === "failed checks"
      ? agentRun.failedChecks.map((check) => check.name)
      : [],
  );
  return steps
    .filter(({ text, output }) => text !== AGENT_START || output)
    .map((step, index, all): Step => {
      const isBroken =
        failedChecks.has(step.text) ||
        (name === "Prepare" && state === "failed" && index === all.length - 1);
      return isBroken ? { ...step, state: "failed" } : step;
    });
}

/** The step in which the agent works. Its output is only what its container says. */
export const AGENT_START = "Starting the agent";

/** The end of a long output, which usually says what went wrong. */
const MAX_OUTPUT = 20_000;

function shorten(step: Step, places: [string, string][]): Step {
  const { output, text } = step;
  const isPath = step.kind === "read" || step.kind === "write";
  const place = isPath
    ? places.find(([folder]) => text.startsWith(folder))
    : undefined;
  return {
    ...step,
    ...(place && { text: `${place[1]}${text.slice(place[0].length)}` }),
    ...(output &&
      output.length > MAX_OUTPUT && {
        output: `(The start is only in the raw log.)\n…${output.slice(-MAX_OUTPUT)}`,
      }),
  };
}

/** What the agent did, from the transcript as `agy` writes it. */
function readAgentSteps({ folder, isRunning }: Facts): Step[] {
  const { transcript } = filesOf(folder);
  const steps = readSteps(readAgentFile(folder, transcript) ?? "");
  // Nothing goes on any more in a run that has ended.
  return isRunning
    ? steps
    : steps.map((step) =>
        step.state === "running" ? { ...step, state: "failed" } : step,
      );
}

function lastSignOf({ folder }: Facts): string | undefined {
  const { agentDir, transcript } = filesOf(folder);
  return isRegularFileIn(agentDir, transcript)
    ? statSync(transcript).mtime.toISOString()
    : undefined;
}

function view(facts: Facts): RunView {
  const { agentDir } = filesOf(facts.folder);
  const places: [string, string][] = [
    [`${join(agentDir, "repo")}/`, ""],
    [`${agentDir}/`, ""],
  ];
  const logged = readStages(facts);
  // A scan changes nothing that could be checked.
  const names =
    kindOf(facts) === "scan"
      ? STAGES.filter((name) => name !== "Checks")
      : STAGES;
  const stages = names.map((name): Stage => {
    const stage = logged.get(name);
    const state = stateOf(name, facts, logged);
    const steps = [
      ...(stage ? finishSteps(stage, facts, state, name) : []),
      ...(name === "Agent" ? readAgentSteps(facts) : []),
    ];
    return {
      name,
      state,
      ...(stage && { startedAt: stage.startedAt }),
      ...(stage?.endedAt && {
        seconds: secondsBetween(stage.startedAt, stage.endedAt),
      }),
      steps: steps.map((step) => shorten(step, places)),
    };
  });
  const isAgentWorking = stages.some(
    ({ name, state }) => name === "Agent" && state === "running",
  );
  const lastSign = isAgentWorking ? lastSignOf(facts) : undefined;
  return { ...summarize(facts), stages, ...(lastSign && { lastSign }) };
}

/** The names of all folders of runs, newest first. */
function listFolders(): string[] {
  if (!existsSync(RUNS)) return [];
  const times = new Map(
    readdirSync(RUNS).flatMap((id): [string, string][] => {
      const name = parseName(id);
      return name ? [[id, name.time]] : [];
    }),
  );
  return [...times.keys()].toSorted((a, b) =>
    (times.get(b) ?? "").localeCompare(times.get(a) ?? ""),
  );
}

type Known = { summary: RunSummary; isRun: boolean; quota: Quota[] };

/** Runs that have ended do not change any more. */
const ended = new Map<string, Known>();

/** Lines such as `Gemini Models   Weekly Limit Remaining   99%   <time>`, from the check of the login. */
function findQuota({ log }: Facts): Quota[] {
  return log.flatMap(({ line }) => {
    const [, name, left] =
      /^\| Gemini Models\s+(\S.*?)\s+Remaining\s+(\d+%)/.exec(line) ?? [];
    return name && left ? [{ name, left }] : [];
  });
}

function readKnown(id: string): Known | undefined {
  const known = ended.get(id);
  if (known) return known;
  const facts = readFacts(id);
  if (!facts) return undefined;
  const read = {
    summary: summarize(facts),
    // Each attempt to start has a folder, but it is only a run if it got somewhere.
    isRun: endOf(facts) !== "not started",
    quota: findQuota(facts),
  };
  if (facts.isFinal) ended.set(id, read);
  return read;
}

const readAll = (): Known[] =>
  listFolders().flatMap((id) => readKnown(id) ?? []);

/** All runs, newest first, and the quota at the latest check. */
export function listRuns(): {
  runs: RunSummary[];
  quota?: { at: string; limits: Quota[] };
} {
  const all = readAll();
  const checked = all.find(({ quota }) => quota.length > 0);
  return {
    runs: all.filter(({ isRun }) => isRun).map(({ summary }) => summary),
    ...(checked && {
      quota: { at: checked.summary.startedAt, limits: checked.quota },
    }),
  };
}

export function readRunView(id: string): RunView | undefined {
  const facts = readFacts(id);
  return facts && view(facts);
}

/** Everything that was written about a run, as text. */
export function readRawLog(id: string): string | undefined {
  const facts = readFacts(id);
  if (!facts) return undefined;
  const time = (at: string) =>
    facts.record.pid > 0 ? `${new Date(at).toLocaleTimeString("en-GB")} ` : "";
  return [
    ...facts.log.map(({ at, line }) => `${time(at)}${line}`),
    "",
    "--- What the agent did ---",
    ...readAgentSteps(facts).map(
      ({ kind, text, state, output }) =>
        `\n[${kind}${state === "done" ? "" : `, ${state}`}] ${text}${output ? `\n${output}` : ""}`,
    ),
    "",
  ].join("\n");
}
