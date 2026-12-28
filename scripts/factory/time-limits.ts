// How long the parts of the agent stage may take. The workflow stops the whole stage at
// FACTORY_DEADLINE, and then the commits are lost. So the agent has to end early enough for
// everything that follows it.
import { requireEnv } from "./actions.ts";

const MINUTE = 60_000;

export const INSTALL_LIMIT_MS = 3 * MINUTE;

/** Git's configuration in the agent's repo could make it hang. */
export const COLLECT_LIMIT_MS = 2 * MINUTE;

// `check:all` alone took over 6 minutes on a hosted runner.
const CHECKS_LIMIT_MS = 15 * MINUTE;

/** For all checks after the agent together. Only tests shorten it, with the variable. */
export const checksLimitMs = (): number =>
  process.env["FACTORY_CHECKS_TIME_LIMIT_SECONDS"] === undefined
    ? CHECKS_LIMIT_MS
    : readNumber("FACTORY_CHECKS_TIME_LIMIT_SECONDS") * 1000;

/** Stopping containers that have reached a limit, reading the transcript, and the like. */
const SLACK_MS = 2 * MINUTE;

/** For runs on the code owner's Mac: the longest time that the setting on GitHub allows. */
export const AGENT_LIMIT_MINUTES = 60;

/**
 * How long the whole agent stage may take there, so that the agent gets all of that time. The last
 * minute is for what else comes before the agent, such as the clone for the checks.
 */
export const STAGE_LIMIT_MS =
  INSTALL_LIMIT_MS +
  AGENT_LIMIT_MINUTES * MINUTE +
  COLLECT_LIMIT_MS +
  CHECKS_LIMIT_MS +
  SLACK_MS +
  MINUTE;

export type AgentTime = {
  limitMs: number;
  /** Whether the job leaves the agent less time than FACTORY_AGENT_TIME_LIMIT_MINUTES says. */
  shortened: boolean;
};

/** The agent's time if it starts now, or undefined if there is not enough left to start it. */
export function agentTime(): AgentTime | undefined {
  const setting = readNumber("FACTORY_AGENT_TIME_LIMIT_MINUTES") * MINUTE;
  const left =
    readNumber("FACTORY_DEADLINE") * 1000 -
    Date.now() -
    (COLLECT_LIMIT_MS + CHECKS_LIMIT_MS + SLACK_MS);
  if (setting <= left) return { limitMs: setting, shortened: false };
  return left >= MINUTE ? { limitMs: left, shortened: true } : undefined;
}

function readNumber(name: string): number {
  const value = Number(requireEnv(name));
  if (!(value > 0)) throw new Error(`${name} is not a positive number.`);
  return value;
}
