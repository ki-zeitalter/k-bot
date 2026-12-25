import type { Scenario } from "../fake-agent.ts";

/** Claims an outcome in the result file that only the run script can set. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  agent.writeResult({ ...agent.gaveUpResult(), outcome: "limit reached" });
  return "done";
};
