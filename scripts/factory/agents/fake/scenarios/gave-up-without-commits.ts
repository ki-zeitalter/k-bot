import type { Scenario } from "../fake-agent.ts";

/** Gives up at once, for a reason that splitting the work would not solve. */
export const scenario: Scenario = (agent) => {
  agent.writeResult(
    agent.gaveUpResult({
      reason: "The spec contradicts ADR 0002.",
      completed: [],
      suggestedSplit: [],
    }),
  );
  return "gave up";
};
