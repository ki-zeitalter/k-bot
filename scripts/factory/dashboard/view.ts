// What the dashboard's server tells its page.
import type { StageName } from "../run-log.ts";
import type { ServiceStatus } from "../service-status.ts";

/** One thing that the agent or the factory did. */
export type Step = {
  kind: "message" | "command" | "read" | "write" | "tool" | "note" | "check";
  text: string;
  state: "running" | "done" | "failed";
  output?: string;
  seconds?: number;
};

export type Stage = {
  name: StageName;
  state: "waiting" | "running" | "done" | "failed" | "skipped";
  /** If it is running and that is known. */
  startedAt?: string;
  seconds?: number;
  steps: Step[];
};

export type Tone = "running" | "good" | "warning" | "bad";

export type RunSummary = {
  /** The name of its folder. */
  id: string;
  ticket: number;
  title: string;
  ticketUrl: string;
  startedAt: string;
  endedAt?: string;
  status: string;
  tone: Tone;
  /** Why there is no PR. */
  reason?: string;
  pullRequest?: string;
};

export type RunView = RunSummary & {
  stages: Stage[];
  /** When the agent last wrote something, while it works. */
  lastSign?: string;
};

export type Quota = { name: string; left: string };

export type State = {
  service: ServiceStatus & {
    /** The end of the log that belongs to the problem. */
    problemLog?: string;
  };
  quota?: { at: string; limits: Quota[] };
  runs: RunSummary[];
};
