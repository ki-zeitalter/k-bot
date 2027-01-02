// The files that the stages of one run pass on to each other, in the folder FACTORY_RUN_DIR.
//
// Only the subfolder `agent/` is visible inside the container. Everything in it may have been
// manipulated once the agent has run, so publish uses nothing from there: the agent stage checks
// and copies what publish needs.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { requireEnv } from "./actions.ts";
import type { ScanResult } from "./architecture-scan/result.ts";
import type { DoneResult, GaveUpResult, Result } from "./result.ts";

/** What a run does: build its ticket, or look for Architecture Findings. */
export type RunKind = "implement" | "scan";

/** From prepare, for the other stages. */
export type Run = {
  kind: RunKind;
  /**
   * The labels that publish removes: the one that started the run, and any other that would start the
   * next one in the same place. None if the run was started by a command.
   */
  labels: string[];
  ticket: number;
  /** The branch for the agent's work. That of a scan is never pushed. */
  branch: string;
  /** The commit of `main` the agent starts from. */
  startCommit: string;
  /** Why prepare refused the ticket, one full sentence each. If there are any, no agent runs. */
  refusals: string[];
  /** The assets that the ticket names. Without any, the run generates none and has no asset relay. */
  assets: string[];
};

/** A check after the agent that did not pass. */
export type FailedCheck = {
  name: string;
  problem:
    | "failed"
    | "stopped at the time limit"
    | "not run because of the time limit";
};

/** Why the agent did not finish, whatever the run was for. */
export type Stopped = { outcome: "limit reached" | "error"; reason: string };

/** From the agent stage, for publish: how the building of a ticket went. */
export type BuildRun =
  | {
      outcome: "done";
      result: DoneResult;
      /** How many sub-agents the transcript shows; missing if it could not be read. */
      subAgents?: number;
    }
  | { outcome: "failed checks"; failedChecks: FailedCheck[] }
  | { outcome: "gave up"; result: GaveUpResult }
  | {
      outcome: "limit reached";
      reason: string;
      /** What the agent reported, if only the asset limit was reached and it went on. */
      result?: Result;
    }
  | { outcome: "error"; reason: string };

/** The same for an Architecture Scan. */
export type ScanRun = { outcome: "scanned"; result: ScanResult } | Stopped;

export type AgentRun = BuildRun | ScanRun;

/** The attached file with the commits of a refused run. */
export const PATCH_NAME = "refused-changes.patch";

export function runFiles() {
  const dir = resolve(requireEnv("FACTORY_RUN_DIR"));
  const agentDir = join(dir, "agent");
  return {
    /** Holds a `Run`. */
    run: join(dir, "run.json"),
    /** Holds an `AgentRun`; missing if the agent stage failed. */
    agentRun: join(dir, "agent-run.json"),
    /** The agent's commits as a git bundle; missing if there are none. */
    commits: join(dir, "commits.bundle"),
    /** The clone for the checks after the agent, which the agent cannot see. */
    checksRepo: join(dir, "checks"),
    /** The starting commit, for running its tests; the agent cannot see it either. */
    startRepo: join(dir, "start"),
    /** For the relay's report, which the agent cannot see. */
    relay: join(dir, "relay"),
    /** The same for the asset relay. */
    assetRelay: join(dir, "asset-relay"),
    /** Empty. Is there if publish found a credential and held back the whole result. */
    blocked: join(dir, "blocked"),
    /** Publish's own clone. */
    publishRepo: join(dir, "publish.git"),
    /** What the agent did, without cost figures; missing if there is none. May hold a credential. */
    transcript: join(dir, "transcript.txt"),
    /**
     * Files in here are attached to the Actions run, and therefore public. Only `outgoing.ts` writes
     * here, after its search for credentials.
     */
    attachments: join(dir, "attachments"),

    agentDir,
    /** The agent's clone, without a remote. */
    repo: join(agentDir, "repo"),
    /** Texts for the agent. */
    input: join(agentDir, "input"),
    ticket: join(agentDir, "input", "ticket.md"),
    /** The direct parent of the ticket; missing if there is none. */
    parent: join(agentDir, "input", "parent.md"),
    /** For an Architecture Scan: the earlier findings, as an `index.md` and one file per ticket. */
    findings: join(agentDir, "input", "findings"),
    /** The same for the open tickets that a trusted author wrote. */
    openTickets: join(agentDir, "input", "open-tickets"),
    prompt: join(agentDir, "input", "prompt.md"),
    resultSchema: join(agentDir, "input", "result-schema.json"),
    /** Written inside the container. */
    output: join(agentDir, "output"),
  };
}

export function writeJson(file: string, value: unknown): void {
  writeFileSync(file, `${JSON.stringify(value, undefined, 2)}\n`);
}

export function readRun(): Run {
  const run: Run = JSON.parse(readFileSync(runFiles().run, "utf8"));
  return run;
}

/** Of any type, because the kind of the run decides it. */
function readReport(): ReturnType<typeof JSON.parse> {
  const failed: Stopped = {
    outcome: "error",
    reason: "The agent stage failed.",
  };
  const file = runFiles().agentRun;
  if (!existsSync(file)) return failed;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // The stage was stopped while it wrote the file.
    return failed;
  }
}

export const readAgentRun = (): AgentRun => readReport();
export const readBuildRun = (): BuildRun => readReport();
export const readScanRun = (): ScanRun => readReport();
