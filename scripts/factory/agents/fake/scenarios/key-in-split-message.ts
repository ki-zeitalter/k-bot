import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** Removing the control character from the commit message would complete the model key. */
export const scenario: Scenario = (agent) => {
  const split = `${DUMMY_MODEL_KEY.slice(0, 9)}\u0001${DUMMY_MODEL_KEY.slice(9)}`;
  agent.commit(`Add notes\n\nUsed ${split}.`, { "notes.txt": "Notes\n" });
  agent.writeResult(agent.doneResult());
  return "done";
};
