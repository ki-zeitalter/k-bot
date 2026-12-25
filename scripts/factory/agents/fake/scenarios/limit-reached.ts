import type { Scenario } from "../fake-agent.ts";

/** Reaches a limit in the middle of its work, so there is no result file. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  return "limit reached";
};
