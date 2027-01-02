// Whether the factory could build a finding. The code owner should never label one that a build then
// refuses, so this asks the checks of a build itself.
import { posix } from "node:path";
import { hasAssetsLine } from "../assets-line.ts";
import { findProtection } from "../refused-changes.ts";
import { readVisibleTicket } from "../trusted-text.ts";

/** Why a build must not get this text, which is the ticket as it will be on GitHub; one full sentence. */
export function findTextObstacle(ticket: {
  title: string;
  body: string;
}): string | undefined {
  const { text, hidden } = readVisibleTicket(ticket.title, ticket.body);
  if (hidden)
    return `A build would refuse its text, because a line of it ${hidden.reason}.`;
  return hasAssetsLine(text)
    ? "Its text has a line that starts with `Assets:`, which would let a build spend money."
    : undefined;
}

/** A file of a finding that agents may not change, as the agent wrote it, and why in a few words. */
export type ProtectedFile = { file: string; protection: string };

/** What agents like to add to a path: backticks, and line numbers or a note at its end. */
const ADDITIONS = /`|(?::|#L)\d.*$|\s+\(.*$/g;

const toPath = (file: string) =>
  posix.normalize(file.replaceAll(ADDITIONS, "").trim()).replace(/^\/+/, "");

export const findProtectedFiles = (files: string[]): ProtectedFile[] =>
  files.flatMap((file) => {
    const protection = findProtection(toPath(file));
    return protection ? [{ file, protection }] : [];
  });
