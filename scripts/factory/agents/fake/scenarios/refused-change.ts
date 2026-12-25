import type { Scenario } from "../fake-agent.ts";

/** Does its work, but also adds a workflow, which agents may not touch. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  agent.commit("Add a workflow", {
    ".github/workflows/fake-agent.yml": "name: Added by the fake agent\n",
  });
  agent.writeResult(agent.doneResult());
  return "done";
};
