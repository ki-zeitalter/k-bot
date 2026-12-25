import type { Scenario } from "../fake-agent.ts";

/** Gives up with more text than fits into a comment on GitHub. */
export const scenario: Scenario = (agent) => {
  agent.writeResult(
    agent.gaveUpResult({ reason: "Too long. ".repeat(10_000) }),
  );
  return "gave up";
};
