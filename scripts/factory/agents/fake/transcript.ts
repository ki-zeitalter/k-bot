import type { RemoveCosts } from "../../transcript.ts";

/** The fake agent's cost figures are on lines of their own. */
export const removeCosts: RemoveCosts = (transcript) =>
  transcript.replaceAll(/^Cost: .*$/gm, "Cost: [removed]");
