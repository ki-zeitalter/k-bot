// The agent's transcript, which is attached to the Actions run and therefore public.
import { existsSync, readFileSync } from "node:fs";
import type { Attachment } from "./outgoing.ts";
import { runFiles } from "./run-files.ts";
import { runSource } from "./run-source.ts";
import { findCredentials, hideLimits, warnAboutLeak } from "./secrets.ts";

/**
 * Part of the adapter contract: `agents/<name>/transcript.ts` exports this function as
 * `removeCosts`. It gets the transcript as the adapter wrote it, and returns it without what the
 * run cost. Only it needs to know the agent's format.
 *
 * It runs outside the container, so it must treat the transcript as untrusted data. If it cannot
 * read the format, it throws; the transcript is then not attached. The limits are removed for all
 * agents, not here.
 */
export type RemoveCosts = (transcript: string) => string;

/** Reads a transcript from the container without cost figures. */
export async function readTranscript(
  agent: string,
  file: string,
): Promise<string> {
  const { removeCosts }: { removeCosts: RemoveCosts } = await import(
    `./agents/${agent}/transcript.ts`
  );
  return hideLimits(removeCosts(readFileSync(file, "utf8")));
}

/** The transcript as attachment, if it may be published, and a sentence about it for GitHub. */
export function takeTranscript(): { attachments: Attachment[]; note: string } {
  const file = runFiles().transcript;
  if (!existsSync(file))
    return { attachments: [], note: "There is no transcript of the agent." };
  const content = readFileSync(file);
  const found = findCredentials(content);
  if (found.length > 0) {
    warnAboutLeak(found);
    return {
      attachments: [],
      note: `The agent's transcript is ${runSource() === "mac" ? "left out" : "not attached"}, because it contains the ${found.join(" and the ")}.`,
    };
  }
  return {
    attachments: [{ name: "transcript.txt", content }],
    note:
      runSource() === "mac"
        ? "The agent's transcript stays there."
        : "The agent's transcript is attached there.",
  };
}
