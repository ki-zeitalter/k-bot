import { execFileSync } from "node:child_process";
import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** The model key is in commits that do not continue from the starting commit. */
export const scenario: Scenario = (agent) => {
  execFileSync("git", ["checkout", "--quiet", "--orphan", "new-history"]);
  agent.commit("Start again", { "notes.txt": DUMMY_MODEL_KEY });
  agent.writeResult(agent.doneResult());
  return "done";
};
