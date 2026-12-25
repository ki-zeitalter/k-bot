import type { Scenario } from "../fake-agent.ts";

/** Reports success, but writes no result file. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  return "done";
};
