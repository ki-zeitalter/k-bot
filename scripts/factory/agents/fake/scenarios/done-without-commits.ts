import type { Scenario } from "../fake-agent.ts";

export const scenario: Scenario = (agent) => {
  agent.writeResult(agent.doneResult());
  return "done";
};
