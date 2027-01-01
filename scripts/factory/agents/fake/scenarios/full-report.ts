import type { Scenario } from "../fake-agent.ts";

/** Fills every list of the result file. */
export const scenario: Scenario = (agent) => {
  agent.commitFile();
  for (let i = 0; i < 2; i++) agent.addToTranscript("Sub-agent started");
  agent.writeResult(
    agent.doneResult({
      seams: {
        agreed: ["The agreed seam"],
        added: [{ seam: "The added seam", reason: "Nothing else fits" }],
      },
      assumptions: ["Assumed one\nwith a second line", "Assumed two"],
      openFindings: ["Left a finding open"],
      reviewedBySubAgents: true,
      notes: ["The glossary lacks a term"],
    }),
  );
  return "done";
};
