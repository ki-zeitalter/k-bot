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
  const shown =
    line.length > MAX_CODE_LENGTH
      ? `${line.slice(0, MAX_CODE_LENGTH).toWellFormed()}…`
      : line;
  const runs = shown.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(0, ...runs.map((run) => run.length)) + 1);
  const padding = runs.length > 0 || shown === "" ? " " : "";
  return `${fence}${padding}${shown}${padding}${fence}`;
}

/** GitHub refuses a longer text. */
const MAX_BODY_LENGTH = 65_536;

/** Cuts a text that is too long at its end, where only the agent's text is. */
export function limitBody(body: string): string {
  if (body.length <= MAX_BODY_LENGTH) return body;
  const notice = "…\n\nCut here, because GitHub allows no longer text.\n";
  // The cut may split a character such as an emoji.
  const start = body.slice(0, MAX_BODY_LENGTH - notice.length).toWellFormed();
  return start + notice;
}
