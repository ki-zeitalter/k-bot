import type { Scenario } from "../fake-agent.ts";

/** Leaves package files that npm could not have written. */
export const scenario: Scenario = (agent) => {
  agent.commit("Break the package files", {
    "package.json": '{ "dependencies": { "broken": 1 } }',
    "package-lock.json": "[".repeat(100_000),
  });
  agent.writeResult(agent.doneResult());
  return "done";
};
