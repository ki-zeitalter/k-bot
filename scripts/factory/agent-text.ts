// The one place where text an agent wrote becomes Markdown. Everything the agent could have chosen
// passes through here before it is posted: its report, and also names and versions from its commits.

/** Longer names are cut. They only point the reviewer to a place in the diff. */
const MAX_CODE_LENGTH = 150;

/** Removes what no text needs, such as control characters. Every function below starts with it. */
function clean(text: string): string {
  return text
    .toWellFormed()
    .replaceAll(/\r\n?/g, "\n")
    .replaceAll(/(?![\n\t])\p{Cc}/gu, "");
}

/** Text of one line, such as a title. */
export function agentLine(text: string): string {
  return clean(text).replaceAll(/\s+/g, " ").trim();
}

/** Text with its own Markdown. It can swallow what follows, for example with an open code block. */
export function agentMarkdown(text: string): string {
  return clean(text).trim();
}

/** A list item, whose further lines stay part of it. */
export function agentItem(text: string): string {
  return `- ${agentMarkdown(text).replaceAll(/\n(?=.)/g, "\n  ")}`;
}

/** A name or version as inline code, which nothing in the text can end or format. */
export function agentCode(text: string): string {
  const line = agentLine(text).replaceAll(/[\p{Cf}\p{Zl}\p{Zp}]/gu, "\uFFFD");
  const characters = [...line];
  const shown =
    characters.length > MAX_CODE_LENGTH
      ? `${characters.slice(0, MAX_CODE_LENGTH).join("")}…`
      : line;
  const runs = shown.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(0, ...runs.map((run) => run.length)) + 1);
  const padding = runs.length > 0 || shown === "" ? " " : "";
  return `${fence}${padding}${shown}${padding}${fence}`;
}
