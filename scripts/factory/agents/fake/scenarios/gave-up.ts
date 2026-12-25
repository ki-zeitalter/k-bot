import type { Scenario } from "../fake-agent.ts";

export const scenario: Scenario = (agent) => {
  agent.commitFile();
  agent.writeResult(agent.gaveUpResult());
  return "gave up";
};
