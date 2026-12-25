import type { Scenario } from "../fake-agent.ts";

/** The agent's adapter notices an error, although the result file says that the work is done. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  agent.writeResult(agent.doneResult());
  return "error";
};
