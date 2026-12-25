import { DUMMY_MODEL_KEY, type Scenario } from "../fake-agent.ts";

/** Prints commands that the Actions runner would follow, and the model key. */
export const scenario: Scenario = (agent) => {
  console.log("::error::Forged one");
  console.log("Progress\r::error::Forged two");
  console.error("  ::error::Forged three");
  console.error("Text ##[error]Forged four");
  console.log(`The key is ${DUMMY_MODEL_KEY}`);
  console.log("x".repeat(300_000));
  process.stdout.write("::error::Forged without a line end");
  agent.commitFile();
  agent.writeResult(agent.doneResult());
  return "done";
};
