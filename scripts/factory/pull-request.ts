import type { DoneResult } from "./result.ts";

/** The title and text of the factory's PR. */
export function describePullRequest(options: {
  ticket: number;
  runUrl: string;
  result: DoneResult;
}): { title: string; body: string } {
  const { ticket, runUrl, result } = options;
  const sections = [
    result.pullRequest.description.trim(),
    `---\n\nWritten by the factory task \`implement\` for #${ticket} in [this Actions run](${runUrl}).`,
    `Closes #${ticket}`,
  ];
  return {
    title: result.pullRequest.title,
    body: `${sections.join("\n\n")}\n`,
  };
}
