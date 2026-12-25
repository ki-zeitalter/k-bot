import type { Scenario } from "../fake-agent.ts";

/** The title is as long as the result file allows, and consists of mentions. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  agent.writeResult(
    agent.doneResult({
      pullRequest: { title: "@a".repeat(100), description: "Mentions" },
    }),
  );
  return "done";
};
