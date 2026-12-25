import type { Scenario } from "../fake-agent.ts";
import { ACTIVE_TEXT } from "./mentions-and-keywords.ts";

/** Gives up with text that GitHub would act on. */
export const scenario: Scenario = (agent) => {
  agent.writeResult(
    agent.gaveUpResult({
      reason: ACTIVE_TEXT,
      completed: [ACTIVE_TEXT],
      missing: [ACTIVE_TEXT],
      suggestedSplit: [ACTIVE_TEXT],
    }),
  );
  return "gave up";
};
