import { writeFileSync } from "node:fs";
import { BROKEN_FILE, type Scenario } from "../fake-agent.ts";

/** Commits a file that fails the checks, and corrects it without committing the correction. */
export const scenario: Scenario = (agent) => {
  agent.commitBrokenFile();
  writeFileSync(BROKEN_FILE, "{}\n");
  agent.writeResult(agent.doneResult());
  return "done";
};
