import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** A committed file contains the model key. */
export const scenario: Scenario = (agent) => {
  agent.commit("Add notes", { "notes.txt": `The key is ${DUMMY_MODEL_KEY}.` });
  agent.writeResult(agent.doneResult());
  return "done";
};
