// Whether the factory could build a finding. The code owner should never label one that the run then
// refuses, so this asks the checks of a run that builds a ticket itself.
import { posix } from "node:path";
import { hasAssetsLine } from "../assets-line.ts";
import { findProtection } from "../refused-changes.ts";
import { readVisibleTicket } from "../trusted-text.ts";
import type { Finding } from "./result.ts";

/** Why no ticket can be built from this text, which is the ticket as it will be on GitHub; one full sentence. */
export function findTextObstacle(ticket: {
  title: string;
  body: string;
}): string | undefined {
  const { text, hidden } = readVisibleTicket(ticket.title, ticket.body);
  if (hidden)
    return `A run that builds it would refuse its text, because a line of it ${hidden.reason}.`;
  return hasAssetsLine(text)
    ? "Its text has a line that starts with `Assets:`, which would let a run that builds it spend money."
    : undefined;
}

/** A file of a finding that agents may not change, as the agent wrote it, and why in a few words. */
export type ProtectedFile = { file: string; protection: string };

/** What agents like to add to a path: backticks, and line numbers or a note at its end. */
const ADDITIONS = /`|(?::|#L)\d.*$|\s+\(.*$/g;

const toPath = (file: string) =>
  posix.normalize(file.replaceAll(ADDITIONS, "").trim()).replace(/^\/+/, "");

/** Inline code of a Markdown text that can be a path: a command, for example, has spaces. */
const findPaths = (text: string): string[] =>
  [...text.matchAll(/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/gs)]
    .map(([, , code = ""]) => code.trim())
    .filter((code) => !/\s/.test(toPath(code)));

/** Those that the finding lists, and those that it names where it says what has to change. */
export function findProtectedFiles({
  files,
  solution,
  acceptanceCriteria,
}: Finding): ProtectedFile[] {
  const found = new Map<string, ProtectedFile>();
  for (const file of [
    ...files,
    ...[solution, ...acceptanceCriteria].flatMap(findPaths),
  ]) {
    const path = toPath(file);
    const protection = findProtection(path);
    if (protection && !found.has(path)) found.set(path, { file, protection });
  }
  return [...found.values()];
}
