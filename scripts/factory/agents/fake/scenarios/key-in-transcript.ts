import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** Only the transcript contains the model key. */
export const scenario: Scenario = (agent) => {
  agent.addToTranscript(`The environment has ${DUMMY_MODEL_KEY}.`);
  agent.commitFile();
  agent.writeResult(agent.doneResult());
  return "done";
};
