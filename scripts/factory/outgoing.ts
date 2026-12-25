// The only way out of a run: what publish makes public is first collected as `Outgoing`, searched
// for the model key as a whole, and then sent. Add new kinds of output here, so that none of them
// can skip the search.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Git } from "./git.ts";
import type { connectToGitHub } from "./github.ts";
import { runFiles } from "./run-files.ts";
import { containsModelKey } from "./secrets.ts";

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

export function outgoingContainsModelKey(outgoing: Outgoing): boolean {
  const { attachments, ...texts } = outgoing;
  return (
    containsModelKey(JSON.stringify(texts)) ||
    attachments.some(
      ({ name, content }) =>
        containsModelKey(name) || containsModelKey(content),
    )
  );
}

export async function send(
  outgoing: Outgoing,
  target: {
    git: Git;
    github: ReturnType<typeof connectToGitHub>;
    branch: string;
    ticket: number;
  },
): Promise<void> {
  const { push, pullRequest, comment, attachments } = outgoing;
  const { git, github, branch, ticket } = target;

  const folder = runFiles().attachments;
  // Nothing that an earlier stage may have put here gets out.
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder);
  for (const { name, content } of attachments)
    writeFileSync(join(folder, basename(name)), content);

  // Replaces the branch of an earlier run.
  if (push) git("push", "--quiet", "--force", "origin", `refs/heads/${branch}`);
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
}
