/** The comment for a ticket that prepare refused. */
export function describeRefusal(options: {
  /** One full sentence each. */
  reasons: string[];
  runUrl: string;
}): string {
  return `The factory task \`implement\` refused this ticket in [this Actions run](${options.runUrl}). The agent did not start.

${options.reasons.map((reason) => `- ${reason}`).join("\n")}

To try again, solve this, read the whole ticket and apply the label again.
`;
}
