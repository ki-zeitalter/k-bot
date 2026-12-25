import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** Gives up, and only the transcript contains the model key. */
export const scenario: Scenario = (agent) => {
  agent.addToTranscript(`The environment has ${DUMMY_MODEL_KEY}.`);
  agent.writeResult(agent.gaveUpResult());
  return "gave up";
};
