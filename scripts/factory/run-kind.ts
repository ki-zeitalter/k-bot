// What a run does, apart from how it runs. Every run goes through the same stages: build-ticket.ts,
// agent-run.ts and publish.ts have what all runs need, such as the trust in the ticket's text, the
// container, the relays, the time limits, the transcript and the search for credentials. A kind of run adds
// one part to each of the three: the building of a ticket in `ticket-build/`, and the Architecture Scan in
// `architecture-scan/`. On GitHub, prepare.ts needs no such part, because a run there only builds tickets.
import type { GitHub } from "./github.ts";
import type { Credential } from "./secrets.ts";
import type { Outgoing, Sent } from "./outgoing.ts";
import type { AgentRun, Run, Stopped } from "./run-files.ts";
import type { TrustedAuthors } from "./trusted-authors.ts";
import type { TrustedText } from "./trusted-text.ts";

/** A kind's part of prepare on the code owner's Mac. */
export type PreparePart = {
  /** Whether the ticket may be an Architecture Finding. */
  acceptsFindings: boolean;
  /**
   * All reasons to refuse the ticket, one full sentence each: those of its text, those of its state, which
   * are the obstacles, and those that only this kind has.
   */
  findRefusals: (
    github: GitHub,
    ticket: { text: TrustedText; obstacles: string[] },
  ) => Promise<string[]>;
  /**
   * Reads what the agent needs beside the ticket, and returns how to write it into the agent's folder. Is not
   * called for a refused ticket.
   */
  readInput: (github: GitHub, trusted: TrustedAuthors) => Promise<() => void>;
  /** The assets that the run may generate, by the text of its ticket. */
  assetsOf: (ticket: string) => string[];
  /** What the App's token for publish may do. */
  publishPermissions: Record<string, "read" | "write">;
};

/** What the agent stage knows once the agent has ended and its container and relays have stopped. */
export type AgentEnd = {
  work:
    | Stopped
    /** The adapter reported that the agent finished. The content of the result file is unchecked. */
    | { outcome: "finished"; resultFile: string };
  /** How many sub-agents the transcript shows; missing if it could not be read. */
  subAgents: number | undefined;
  /** Whether the asset relay refused a request because of the asset limit. */
  assetLimitReached: boolean;
};

/**
 * A kind's part of the agent stage. The stage's rule applies here, too: no git in the agent's repo
 * outside the container once the agent has run.
 */
export type AgentPart<KindOfRun extends AgentRun> = {
  /** The template of the prompt, with placeholders such as `{{ticket}}`. */
  prompt: URL;
  /** The values for the placeholders that not every kind has. */
  promptValues: (
    run: Run,
    options: { canMakeAssets: boolean },
  ) => Record<string, string>;
  /** The format of the result file as JSON Schema. */
  resultSchema: object;
  /** Runs before the agent can change anything. */
  beforeAgent: () => void;
  /**
   * Collects what the agent left apart from the transcript, checks it and decides the outcome. Also
   * runs if the agent was stopped, but not if it never started.
   */
  afterAgent: (run: Run, end: AgentEnd) => Promise<KindOfRun>;
};

/** What a kind wants to publish, before anything of it is out. */
export type Work = {
  /** Credentials in data that `Outgoing` only points to, such as commits. */
  found: Credential[];
  /**
   * Works out what the run publishes. Is not called if a credential was found. Publish adds the
   * transcript itself; the note says what became of it.
   */
  compose: (transcriptNote: string) => Outgoing;
};

/** A kind's part of publish. It sends nothing itself: that would skip the search for credentials. */
export type PublishPart = {
  takeWork: (run: Run) => Promise<Work>;
  /** The comment if publishing fails. It must have nothing from the agent. */
  describeFailure: (run: Run, sent: Sent) => string;
};
