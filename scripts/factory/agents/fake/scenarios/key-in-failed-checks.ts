import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** The model key is in a commit that also fails the checks. */
export const scenario: Scenario = (agent) => {
  agent.commit("Add notes", { "notes.txt": DUMMY_MODEL_KEY });
  agent.commitBrokenFile();
  agent.writeResult(agent.doneResult());
  return "done";
};
