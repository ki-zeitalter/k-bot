import type { Scenario } from "../fake-agent.ts";

/** Reports success, but the result file has no PR title. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  agent.writeResult({ ...agent.doneResult(), pullRequest: {} });
  return "done";
};
