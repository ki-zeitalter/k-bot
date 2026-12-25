import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** The model key is where the PR's text is cut, so that only a part of it would be posted. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  agent.writeResult(
    agent.doneResult({
      pullRequest: {
        title: "Add the fake agent's file",
        description: `${DUMMY_MODEL_KEY} `.repeat(3000),
      },
    }),
  );
  return "done";
};
