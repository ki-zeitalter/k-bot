// The only way out for anything an agent could have influenced: publish first collects it as
// `Outgoing`, searches it for the model key as a whole, and then sends it. Add new kinds of output
// here, so that none of them can skip the search. Publish itself comments only what the factory
// alone wrote: why it refused a ticket, and that publishing failed.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Git } from "./git.ts";
import type { GitHub } from "./github.ts";
import { runFiles, type Run } from "./run-files.ts";
import { containsCredential } from "./secrets.ts";

/** A file for the Actions run. */
export type Attachment = { name: string; content: string | Buffer };

export type Outgoing = {
  /** Whether the ticket's branch is pushed. Its commits are searched by themselves. */
  push: boolean;
  pullRequest?: { title: string; body: string };
  /** For the ticket. */
  comment?: string;
  attachments: Attachment[];
};

export function outgoingContainsCredential(outgoing: Outgoing): boolean {
  const { attachments, ...texts } = outgoing;
  return (
    containsCredential(JSON.stringify(texts)) ||
    attachments.some(
      ({ name, content }) =>
        containsCredential(name) || containsCredential(content),
    )
  );
}

/** Sending failed. Says what got out before that. */
export class SendingFailed extends Error {
  readonly pushed: boolean;

  constructor(pushed: boolean, cause: unknown) {
    super("The result of the run was not fully published.", { cause });
    this.pushed = pushed;
  }
}

/** Throws `SendingFailed` if GitHub does not accept something. */
export async function send(
  outgoing: Outgoing,
  target: {
    git: Git;
    github: GitHub;
    run: Run;
  },
): Promise<void> {
  const { push, pullRequest, comment, attachments } = outgoing;
  const { git, github } = target;
  const { branch, ticket } = target.run;

  const folder = runFiles().attachments;
  // Nothing that an earlier stage may have put here gets out.
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder);
  for (const { name, content } of attachments)
    writeFileSync(join(folder, basename(name)), content);

  let pushed = false;
  try {
    if (push) {
      // Replaces the branch of an earlier run.
      git("push", "--quiet", "--force", "origin", `refs/heads/${branch}`);
      pushed = true;
    }
    if (pullRequest) {
      const url = await github.openPullRequest({
        ...pullRequest,
        head: branch,
        base: "main",
      });
      console.log(`Opened ${url}`);
    }
    if (comment !== undefined) {
      await github.comment(ticket, comment);
      console.log("Opened no PR. The comment on the ticket says why.");
    }
  } catch (error) {
    throw new SendingFailed(pushed, error);
  }
}
