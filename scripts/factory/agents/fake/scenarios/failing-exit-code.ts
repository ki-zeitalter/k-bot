import type { Scenario } from "../fake-agent.ts";

/** Does its work, but the process ends with an exit code that signals failure. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  agent.writeResult(agent.doneResult());
  process.exitCode = 1;
  return "done";
};
