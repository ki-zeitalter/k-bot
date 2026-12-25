import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** A file name contains the model key. */
export const scenario: Scenario = (agent) => {
  agent.commit("Add notes", { [`notes/${DUMMY_MODEL_KEY}.txt`]: "Notes\n" });
  agent.writeResult(agent.doneResult());
  return "done";
};
