import { execFileSync } from "node:child_process";
import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** The author's name contains the model key. */
export const scenario: Scenario = (agent) => {
  execFileSync("git", ["config", "user.name", DUMMY_MODEL_KEY]);
  agent.commitFile();
  agent.writeResult(agent.doneResult());
  return "done";
};
