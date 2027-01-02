// The only way out for anything an agent could have influenced: publish first collects it as
// `Outgoing`, searches it for the credentials as a whole, and then sends it. Add new kinds of output
// here, so that none of them can skip the search. Publish itself comments only what the factory
// alone wrote: why it refused a ticket, and that publishing failed.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Git } from "./git.ts";
import type { GitHub } from "./github.ts";
import { runFiles, type Run } from "./run-files.ts";
import { findCredentials, type Credential } from "./secrets.ts";

/** A file for the Actions run. */
export type Attachment = { name: string; content: string | Buffer };

export type NewTicket = { title: string; body: string; labels: string[] };

export type Outgoing = {
  /**
   * The clone from which the ticket's branch is pushed; missing if nothing is. Its commits are searched
   * by themselves.
   */
  pushFrom?: Git;
  pullRequest?: { title: string; body: string };
  /** New tickets, in this order. */
  newTickets?: NewTicket[];
  /** For the ticket, or how to write it once the numbers of the new tickets are known. */
  comment?: string | ((filed: number[]) => string);
  /** Whether the ticket is closed as completed, after everything else. */
  closesTicket?: boolean;
  attachments: Attachment[];
};

export function findCredentialsInOutgoing(outgoing: Outgoing): Credential[] {
  const { attachments, pushFrom: _, comment, ...texts } = outgoing;
  // The numbers do not matter, but there have to be as many as there will be.
  const numbers = (outgoing.newTickets ?? []).map((_ticket, index) => index);
  return [
    JSON.stringify(texts),
    JSON.stringify(
      typeof comment === "function" ? comment(numbers) : comment,
    ) ?? "",
    ...attachments.flatMap(({ name, content }) => [name, content]),
  ].flatMap(findCredentials);
}

/** What of the result got out. */
export type Sent = {
  pushed: boolean;
  /** The numbers of the new tickets. */
  filed: number[];
};

/** Sending failed. Says what got out before that. */
export class SendingFailed extends Error {
  readonly sent: Sent;

  constructor(sent: Sent, cause: unknown) {
    super("The result of the run was not fully published.", { cause });
    this.sent = sent;
  }
}

/** Throws `SendingFailed` if GitHub does not accept something. */
export async function send(
  outgoing: Outgoing,
  { github, run }: { github: GitHub; run: Run },
): Promise<void> {
  const { pushFrom, pullRequest, newTickets, comment, attachments } = outgoing;
  const { branch, ticket } = run;

  const folder = runFiles().attachments;
  // Nothing that an earlier stage may have put here gets out.
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder);
  for (const { name, content } of attachments)
    writeFileSync(join(folder, basename(name)), content);

  const sent: Sent = { pushed: false, filed: [] };
  try {
    if (pushFrom) {
      // Replaces the branch of an earlier run.
      pushFrom("push", "--quiet", "--force", "origin", `refs/heads/${branch}`);
      sent.pushed = true;
    }
    if (pullRequest) {
      const url = await github.openPullRequest({
        ...pullRequest,
        head: branch,
        base: "main",
      });
      console.log(`Opened ${url}`);
    }
    for (const newTicket of newTickets ?? []) {
      const { number, url } = await github.createTicket(newTicket);
      sent.filed.push(number);
      console.log(`Filed ${url}`);
    }
    if (comment !== undefined) {
      await github.comment(
        ticket,
        typeof comment === "function" ? comment(sent.filed) : comment,
      );
      console.log("The comment on the ticket says how the run ended.");
    }
    if (outgoing.closesTicket) await github.closeTicket(ticket);
  } catch (error) {
    throw new SendingFailed(sent, error);
  }
}
