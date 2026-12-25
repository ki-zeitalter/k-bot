import type { Scenario } from "../fake-agent.ts";

/** Says that the work is done, but the committed file fails `check:all`. */
export const scenario: Scenario = (agent) => {
  agent.commitBrokenFile();
  agent.writeResult(agent.doneResult());
  return "done";
};
