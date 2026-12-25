import { DUMMY_SPEND_LIMIT, type Scenario } from "../fake-agent.ts";

/** Names the spend limit in every text. */
export const scenario: Scenario = (agent) => {
  const text = `Stopped before $${DUMMY_SPEND_LIMIT}.`;
  agent.addToTranscript(text);
  console.log(text);
  agent.commit(text, { "notes.txt": "Notes\n" });
  agent.writeResult(
    agent.doneResult({
      assumptions: [text],
      pullRequest: { title: text, description: text },
    }),
  );
  return "done";
};
