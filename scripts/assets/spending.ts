// The record of all requests to fal.ai and what they cost, beside the key and the limits in the
// key's volume (scripts/agent-container). All worktrees share it. SQLite's lock keeps processes that
// run at the same time from exceeding a limit together, and does not outlive a process that dies.
import { DatabaseSync } from "node:sqlite";
import type { Tracking } from "./fal.ts";

/** `price` and `limit`, that of the branch, are in millionths of a dollar. */
export type Booking = {
  branch: string;
  fingerprint: string;
  price: number;
  limit: number;
  /** An unfinished request that fal.ai may have or not. Both stay booked. */
  replaces?: number | undefined;
};

/** Amounts are whole millionths of a dollar, so that sums are exact. */
export const toMicros = (dollars: number) =>
  Math.ceil(Number((dollars * 1e6).toFixed(3)));

/** Such as $0.08 or $0.022 */
export const formatPrice = (micros: number) =>
  `$${(micros / 1e6).toFixed(4).replace(/0{1,2}$/, "")}`;

/** A request without a saved result. Without `tracking`, fal.ai may have it or not. */
export type Unfinished = { id: number; tracking?: Tracking };

/*
 * The states of a request:
 * - sending: booked. fal.ai may have it or not.
 * - sent: fal.ai has it, and its result has not been saved yet.
 * - closed: nothing more to do. It stays booked.
 */
export function openSpending(file: string) {
  const db = new DatabaseSync(file, { timeout: 30_000 });
  db.exec(`CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY,
    branch TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    micros INTEGER NOT NULL,
    state TEXT NOT NULL,
    status_url TEXT,
    response_url TEXT,
    created_at TEXT NOT NULL
  ) STRICT`);

  /** No other process can write meanwhile. */
  function exclusively<T>(action: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = action();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const spentOn = (branch: string) =>
    Number(
      db
        .prepare(
          "SELECT coalesce(sum(micros), 0) AS sum FROM requests WHERE branch = ?",
        )
        .get(branch)?.["sum"],
    );

  function findUnfinished(
    branch: string,
    fingerprint: string,
  ): Unfinished | undefined {
    const row = db
      .prepare(
        "SELECT id, status_url, response_url FROM requests WHERE branch = ? AND fingerprint = ? AND state != 'closed'",
      )
      .get(branch, fingerprint);
    if (!row) return undefined;
    const { id, status_url: statusUrl, response_url: responseUrl } = row;
    return typeof statusUrl === "string" && typeof responseUrl === "string"
      ? { id: Number(id), tracking: { statusUrl, responseUrl } }
      : { id: Number(id) };
  }

  return {
    spentOn,
    findUnfinished,
    /** Returns the number of the request, or nothing if it would exceed the limit. */
    book: ({
      branch,
      fingerprint,
      price,
      limit,
      replaces,
    }: Booking): number | undefined =>
      exclusively(() => {
        if (spentOn(branch) + price > limit) return undefined;
        // Unless fal.ai has confirmed it meanwhile
        if (replaces !== undefined)
          db.prepare(
            "UPDATE requests SET state = 'closed' WHERE id = ? AND state = 'sending'",
          ).run(replaces);
        if (findUnfinished(branch, fingerprint))
          throw new Error("Another process is sending the same request.");
        const { lastInsertRowid } = db
          .prepare(
            "INSERT INTO requests (branch, fingerprint, micros, state, created_at) VALUES (?, ?, ?, 'sending', ?)",
          )
          .run(branch, fingerprint, price, new Date().toISOString());
        return Number(lastInsertRowid);
      }),
    markSent: (id: number, { statusUrl, responseUrl }: Tracking) =>
      db
        .prepare(
          "UPDATE requests SET state = 'sent', status_url = ?, response_url = ? WHERE id = ?",
        )
        .run(statusUrl, responseUrl, id),
    /** The request has no result. It stays booked unless it `isFree`. */
    giveUp: (id: number, isFree: boolean) =>
      db
        .prepare(
          "UPDATE requests SET state = 'closed', micros = iif(?, 0, micros) WHERE id = ?",
        )
        .run(isFree ? 1 : 0, id),
    /** `save` stores the result. It runs alone, so parallel requests for one asset cannot undo each other's changes. Returns whether it was called: another process may have been faster. */
    finish: (id: number, save: () => void) =>
      exclusively(() => {
        const row = db
          .prepare("SELECT state FROM requests WHERE id = ?")
          .get(id);
        if (row?.["state"] === "closed") return false;
        save();
        db.prepare("UPDATE requests SET state = 'closed' WHERE id = ?").run(id);
        return true;
      }),
  };
}
