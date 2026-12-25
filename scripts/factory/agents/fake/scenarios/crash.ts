import type { Scenario } from "../fake-agent.ts";

/** The adapter ends before it reports an outcome. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  throw new Error("The fake agent crashed, as its scenario says.");
};
