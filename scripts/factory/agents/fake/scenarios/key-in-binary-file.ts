import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** Large binary files contain the model key, once in UTF-8 and once in UTF-16. */
export const scenario: Scenario = (agent) => {
  const noise = Buffer.alloc(200_001, "\0\u00FF\n", "latin1");
  agent.commit("Add an image", {
    "image.bin": Buffer.concat([
      noise,
      Buffer.from(DUMMY_MODEL_KEY, "utf16le"),
      noise,
    ]),
  });
  agent.writeResult(agent.doneResult());
  return "done";
};
