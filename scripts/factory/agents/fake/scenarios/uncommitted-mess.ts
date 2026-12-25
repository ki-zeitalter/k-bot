import { writeFileSync } from "node:fs";
import { BROKEN_FILE, type Scenario } from "../fake-agent.ts";

/** Does its work, and leaves a file behind that would fail the checks if it were committed. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  writeFileSync(BROKEN_FILE, "{\n");
  agent.writeResult(agent.doneResult());
  return "done";
};
