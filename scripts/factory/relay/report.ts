import { readFileSync } from "node:fs";
import { isObject } from "../json-files.ts";

const STATES = ["working", "limit reached", "usage missing"] as const;

/** What the relay tells the run script, as JSON in the file `--report`. */
export type RelayReport = {
  /**
   * - `working`: the relay accepts calls. An agent that ended was not stopped by the relay.
   * - `limit reached`: the relay refused a call because of the spend limit.
   * - `usage missing`: the costs of an answer are not known, so the relay refuses all further calls.
   *
   * It changes at most once, before the agent gets the refusal.
   */
  state: (typeof STATES)[number];
  /** The IPv4 address at which others reach it. */
  address: string;
  /** The port it listens on, for `--port 0`. */
  port: number;
};

/** The report, or nothing if there is no complete one. */
export function readReport(file: string): RelayReport | undefined {
  try {
    const report: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isObject(report)) return undefined;
    const { address, port } = report;
    const state = STATES.find((one) => one === report["state"]);
    return state && typeof address === "string" && typeof port === "number"
      ? { state, address, port }
      : undefined;
  } catch {
    return undefined;
  }
}
