// The log of an Actions run is public, and the runner follows commands in it, such as `::error::`.
// Everything that agent-written text could be in goes through here on its way to the log: output of
// the container and of git, and answers from GitHub. For the steps that run the agent and publish, the
// workflow also stops the runner from following commands. That is a deliberate second layer, for output
// that misses this file.
import type { Readable, Writable } from "node:stream";
import { hideCredential, hideSpendLimit } from "./secrets.ts";

/** The runner also ends a line at a carriage return. */
const LINE_END = /\r\n|\r|\n/;

/** Longer lines are cut, because a line has to be complete before it can be searched. */
const MAX_LINE_LENGTH = 64 * 1024;

/** Longer than a secret, so that the cut never leaves a part of one. */
const CUT_MARGIN = 4 * 1024;

/** The bar keeps the runner from seeing `::` at the start; it finds `##[` anywhere in a line. */
function safeLine(line: string): string {
  const text = hideSpendLimit(hideCredential(line)).replaceAll("##[", "## [");
  return `| ${text}\n`;
}

/** Makes text of one or more lines safe for the log. */
export function forLog(text: string): string {
  return text.trimEnd().split(LINE_END).map(safeLine).join("").trimEnd();
}

/** Copies a command's output to the log while it runs. */
export function copyToLog(from: Readable, to: Writable): void {
  let line = "";
  let cut = false;
  from.setEncoding("utf8");
  from.on("data", (chunk: string) => {
    const lines = (line + chunk).split(LINE_END);
    line = lines.pop() ?? "";
    for (const complete of lines) {
      if (!cut) to.write(safeLine(complete));
      cut = false;
    }
    if (cut) line = "";
    else if (line.length > MAX_LINE_LENGTH) {
      to.write(safeLine(`${hideCredential(line).slice(0, -CUT_MARGIN)}…`));
      line = "";
      cut = true;
    }
  });
  from.on("end", () => {
    if (line) to.write(safeLine(line));
  });
}
