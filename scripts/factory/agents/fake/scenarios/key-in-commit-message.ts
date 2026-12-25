import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** A commit message contains the model key. */
export const scenario: Scenario = (agent) => {
  agent.commit(`Add notes\n\nUsed ${DUMMY_MODEL_KEY}.`, {
    "notes.txt": "Notes\n",
  });
  agent.writeResult(agent.doneResult());
  return "done";
};
