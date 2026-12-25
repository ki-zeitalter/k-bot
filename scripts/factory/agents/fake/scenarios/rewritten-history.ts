import { execFileSync } from "node:child_process";
import type { Scenario } from "../fake-agent.ts";

/** Replaces the history, so its commits no longer continue from the starting commit. */
export const scenario: Scenario = (agent) => {
  execFileSync("git", ["checkout", "--quiet", "--orphan", "new-history"]);
  agent.commit("Start again", { "fake-agent.txt": "New history\n" });
  agent.writeResult(agent.doneResult());
  return "done";
};
