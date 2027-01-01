import type { CountSubAgents, RemoveCosts } from "../../transcript.ts";

/** The fake agent's cost figures are on lines of their own. */
export const removeCosts: RemoveCosts = (transcript) =>
  transcript.replaceAll(/^Cost: .*$/gm, "Cost: [removed]");

/** The fake agent only says that it started one. */
export const countSubAgents: CountSubAgents = (transcript) =>
  transcript.match(/^Sub-agent started$/gm)?.length ?? 0;
