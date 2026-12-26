/** What the relay tells the run script, as JSON in the file `--report`. */
export type RelayReport = {
  /**
   * - `working`: the relay accepts calls. An agent that ended was not stopped by the relay.
   * - `limit reached`: the relay refused a call because of the spend limit.
   * - `usage missing`: the costs of an answer are not known, so the relay refuses all further calls.
   *
   * It changes at most once, before the agent gets the refusal.
   */
  state: "working" | "limit reached" | "usage missing";
  /** The port it listens on, for `--port 0`. */
  port: number;
};
