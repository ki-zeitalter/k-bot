import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** A later commit removes the file with the model key. */
export const scenario: Scenario = (agent) => {
  agent.commit("Add notes", { "notes.txt": DUMMY_MODEL_KEY });
  agent.commit("Remove the key", { "notes.txt": "Nothing here\n" });
  agent.writeResult(agent.doneResult());
  return "done";
};
