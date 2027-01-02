// Decides what the code owner hears about the service on their Mac: as notifications there, because
// nobody reads the log, and as messages on their phone.
import { DASHBOARD_URL } from "./dashboard/address.ts";
import { listRuns, ticketUrl } from "./dashboard/runs.ts";
import type { RunSummary } from "./dashboard/view.ts";
import { createMemory } from "./memory.ts";
import type { Phone } from "./phone.ts";
import type { RunKind } from "./run-files.ts";

/** A ticket that waits, and for what. */
export type Waiting = { ticket: number; title: string; kind: RunKind };

/** A run that could not start, or whose result could not be published. */
export type FailedRun = Waiting & {
  /** When the service started it. */
  startedAt: number;
  /** Missing if GitHub did not say whether the ticket still has its label. */
  triesAgain: boolean | undefined;
};

/** Why the service cannot work, since it last could. */
type Problem = {
  text: string;
  /** When it was last noticed. */
  noticedAt: number;
  lastedMs: number;
  /** What the phone was told, once it has lasted long enough. */
  reported?: string | undefined;
};

/** What was already said, so that it is not said again while it lasts. */
type Said = {
  /** The ticket that waits for another try. */
  failedTicket?: number | undefined;
  problem?: Problem | undefined;
};

/** Shorter problems are not worth a message on the phone. */
const LONG_PROBLEM_POLLS = 30;
/** A longer time between two failures means that the Mac was asleep. */
const LONGEST_ROUND_POLLS = 5;

const FAILURES: Record<RunKind, { onMac: string; onPhone: string }> = {
  implement: {
    onMac: "Ticket #N could not be built.",
    onPhone: "could not be built.",
  },
  scan: {
    onMac: "The Architecture Scan for ticket #N failed.",
    onPhone: "The Architecture Scan failed.",
  },
};

export const describeFailure = ({ kind, ticket }: Waiting) =>
  FAILURES[kind].onMac.replace("#N", `#${ticket}`);

const findRun = (ticket: number) =>
  listRuns().runs.find((run) => run.ticket === ticket);

function describeEnd({ kind, status, tone, pullRequest }: RunSummary) {
  if (kind === "scan")
    return tone === "good"
      ? { sign: "🔎", result: status }
      : { sign: "⚠️", result: `The Architecture Scan failed: ${status}` };
  return { sign: pullRequest ? "✅" : "❌", result: status };
}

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

  /** Says how the run of a ticket ended, so that the code owner knows when there is a PR to review. */
  function runEnded({ ticket, title }: Waiting): void {
    remember({ failedTicket: undefined });
    const run = findRun(ticket);
    const onMac = run
      ? `${run.title}: ${run.status}.${run.pullRequest || run.kind === "scan" ? "" : " There is no PR."}`
      : "The ticket says how it ended.";
    notify(`Ticket #${ticket} is done. ${onMac}`);
    const { sign, result } = run
      ? describeEnd(run)
      : { sign: "❌", result: "The ticket says how it ended." };
    phone.send(
      `${sign} #${ticket} ${run?.title ?? title}: ${result}`,
      run?.pullRequest ?? ticketUrl(ticket),
    );
  }

  /** Says it once for as long as the ticket waits for another try. */
  function runFailed(failed: FailedRun): void {
    const { ticket, title, kind, startedAt, triesAgain } = failed;
    const run = findRun(ticket);
    // Only something after that has failed, such as removing the label.
    if (run?.pullRequest && Date.parse(run.startedAt) >= startedAt) {
      runEnded(failed);
      return;
    }
    if (triesAgain !== false && said.failedTicket === ticket) return;
    remember({ failedTicket: triesAgain === false ? undefined : ticket });
    const again = triesAgain ? " The factory tries again every half hour." : "";
    notify(
      `${describeFailure(failed)} The reason is at ${DASHBOARD_URL}.${again}`,
    );
    const next =
      triesAgain === false
        ? " The factory does not try again by itself."
        : again;
    phone.send(
      `⚠️ #${ticket} ${title}: ${FAILURES[kind].onPhone}${next}`,
      ticketUrl(ticket),
    );
  }

  return {
    runEnded,
    runFailed,

    /** Something keeps the service from working. */
    serviceFailed(text: string): void {
      const now = Date.now();
      const { problem } = said;
      const lastedMs = problem
        ? problem.lastedMs +
          Math.min(now - problem.noticedAt, LONGEST_ROUND_POLLS * pollMs)
        : 0;
      const isNews =
        !problem?.reported && lastedMs >= LONG_PROBLEM_POLLS * pollMs;
      const reported = isNews ? text : problem?.reported;
      remember({ problem: { text, noticedAt: now, lastedMs, reported } });
      if (text !== problem?.text) notify(text);
      if (isNews) phone.send(`⚠️ The factory has a problem: ${text}`);
    },

    /** The service works, and these tickets have a label. */
    serviceWorks(tickets: { number: number }[]): void {
      const { problem, failedTicket } = said;
      if (problem) {
        remember({ problem: undefined });
        const minutes = Math.max(1, Math.round(problem.lastedMs / 60_000));
        if (problem.reported)
          phone.send(
            `👍 The factory works again after about ${minutes} ${minutes === 1 ? "minute" : "minutes"}. The problem was: ${problem.reported}`,
          );
      }
      // It no longer waits. If it gets a label again, a failure is news.
      if (!tickets.some(({ number }) => number === failedTicket))
        remember({ failedTicket: undefined });
    },
  };
}
