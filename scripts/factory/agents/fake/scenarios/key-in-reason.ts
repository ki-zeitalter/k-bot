import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** Gives up without commits, and names the model key in its reason. */
export const scenario: Scenario = (agent) => {
  agent.writeResult(
    agent.gaveUpResult({ reason: `${DUMMY_MODEL_KEY} did not work.` }),
  );
  return "gave up";
};
