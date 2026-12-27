import type { Outcome, Scenario } from "../fake-agent.ts";

/**
 * Sends two model calls to the relay and reports success, whatever the answers are. With the
 * placeholder for the model key, Google refuses both.
 */
export const scenario: Scenario = async (agent): Promise<Outcome> => {
  for (let call = 0; call < 2; call++)
    agent.addToTranscript(`The relay answered ${await agent.callRelay()}`);
  agent.commitFile();
  agent.writeResult(agent.doneResult());
  return "done";
};
