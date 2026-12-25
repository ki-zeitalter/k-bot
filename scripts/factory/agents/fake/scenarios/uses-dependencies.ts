import { existsSync } from "node:fs";
import type { Scenario } from "../fake-agent.ts";

/** Works only if the dependencies are installed when the agent starts. */
export const scenario: Scenario = (agent) => {
  if (!existsSync("node_modules")) return "error";
  agent.commitFile();
  agent.writeResult(agent.doneResult());
  return "done";
};
