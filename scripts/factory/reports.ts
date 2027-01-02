// Decides what the code owner hears about the service on their Mac: as notifications there, because
// nobody reads the log, and as messages on their phone.
import { DASHBOARD_URL } from "./dashboard/address.ts";
import { listRuns, ticketUrl } from "./dashboard/runs.ts";
import type { RunSummary } from "./dashboard/view.ts";
import { createMemory } from "./memory.ts";
import type { Phone } from "./phone.ts";
import type { RunKind } from "./run-files.ts";

/** A run that could not start, or whose result could not be published. */
export type FailedRun = {
  ticket: number;
  title: string;
  kind: RunKind;
  triesAgain: boolean;
};

/** Why the service cannot work, since it last could. */
type Problem = {
  text: string;
  /** When it was last noticed. */
  noticedAt: number;
  lastedMs: number;
  /** Whether it lasted long enough for the phone. */
  isOnPhone: boolean;
};

/** What was already said, so that it is not said again while it lasts. */
type Said = {
  failure?: { ticket: number; text: string } | undefined;
  problem?: Problem | undefined;
};

/** In polls. Shorter problems are not worth a message on the phone. */
const LONG_PROBLEM = 30;
/** In polls. A longer time between two failures means that the Mac was asleep. */
const LONGEST_ROUND = 5;

function describeEnd({
  kind,
  ticket,
  title,
  status,
  tone,
  ...run
}: RunSummary) {
  const start = `#${ticket} ${title}:`;
  if (kind === "scan")
    return tone === "good"
      ? `🔎 ${start} ${status}`
      : `⚠️ ${start} The Architecture Scan failed: ${status}`;
  return `${run.pullRequest ? "✅" : "❌"} ${start} ${status}`;
}

export const describeFailure = ({ kind, ticket }: FailedRun) =>
  kind === "scan"
    ? `The Architecture Scan for ticket #${ticket} failed.`
    : `Ticket #${ticket} could not be built.`;

export type Reports = ReturnType<typeof createReports>;

export function createReports(options: {
  phone: Phone;
  notify: (text: string) => void;
  pollMs: number;
}) {
  const { phone, notify, pollMs } = options;
  const memory = createMemory<Said>("said.json", {});
  let said = memory.read();
  const remember = (more: Said) => {
    said = { ...said, ...more };
    memory.write(said);
  };

  return {
    /** Says how the run of a ticket ended, so that the code owner knows when there is a PR to review. */
    runEnded(ticket: number): void {
      remember({ failure: undefined });
      const run = listRuns().runs.find((other) => other.ticket === ticket);
      const result = run
        ? `${run.title}: ${run.status}.${run.pullRequest || run.kind === "scan" ? "" : " There is no PR."}`
        : "The ticket says how it ended.";
      notify(`Ticket #${ticket} is done. ${result}`);
      if (run) phone.send(describeEnd(run), run.pullRequest ?? run.ticketUrl);
      else
        phone.send(
          `❌ #${ticket}: The ticket says how it ended.`,
          ticketUrl(ticket),
        );
    },

    /** Says it once for as long as the ticket fails in the same way. */
    runFailed(run: FailedRun): void {
      const { ticket, title, kind, triesAgain } = run;
      const again = triesAgain
        ? " The factory tries again every half hour."
        : "";
      const text = `${describeFailure(run)} The reason is at ${DASHBOARD_URL}.${again}`;
      if (said.failure?.text === text) return;
      remember({ failure: { ticket, text } });
      notify(text);
      const what =
        kind === "scan"
          ? "The Architecture Scan failed."
          : "could not be built.";
      phone.send(`⚠️ #${ticket} ${title}: ${what}${again}`, ticketUrl(ticket));
    },

    /** Something keeps the service from working. */
    serviceFailed(text: string): void {
      const now = Date.now();
      const { problem } = said;
      const lastedMs = problem
        ? problem.lastedMs +
          Math.min(now - problem.noticedAt, LONGEST_ROUND * pollMs)
        : 0;
      const isLong = lastedMs >= LONG_PROBLEM * pollMs;
      remember({
        problem: { text, noticedAt: now, lastedMs, isOnPhone: isLong },
      });
      if (text !== problem?.text) notify(text);
      if (isLong && !problem?.isOnPhone)
        phone.send(`⚠️ The factory has a problem: ${text}`);
    },

    /** The service works, and these tickets have a label. */
    serviceWorks(tickets: { number: number }[]): void {
      const { problem, failure } = said;
      if (problem) {
        remember({ problem: undefined });
        const minutes = Math.max(1, Math.round(problem.lastedMs / 60_000));
        if (problem.isOnPhone)
          phone.send(
            `👍 The factory works again after about ${minutes} ${minutes === 1 ? "minute" : "minutes"}. The problem was: ${problem.text}`,
          );
      }
      // It no longer waits. If it gets a label again, a failure is news.
      if (failure && !tickets.some(({ number }) => number === failure.ticket))
        remember({ failure: undefined });
    },
  };
}
