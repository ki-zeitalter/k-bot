import { agentCommitMessage } from "./agent-text.ts";
import type { Git } from "./git.ts";
import { AUTHOR } from "./identity.ts";
import type { Run } from "./run-files.ts";
import { searchCredentials, type Credential } from "./secrets.ts";

/**
 * Imports the agent's commits from a git bundle into a branch of a repo the agent had no access to.
 * Throws if they do not continue from the commit the agent was given.
 */
export function importCommits(
  git: Git,
  run: Run,
  bundle: string,
  branch: string,
): void {
  try {
    git("fetch", "--quiet", "--no-tags", bundle, `+HEAD:refs/heads/${branch}`);
    git("merge-base", "--is-ancestor", run.startCommit, `refs/heads/${branch}`);
  } catch (error) {
    throw new Error(
      "The agent's commits are unusable: they do not continue from the starting commit.",
      { cause: error },
    );
  }
}

/** Replaces ids of the agent's commits, also shortened ones, by those of the rewritten commits. */
export type UpdateIds = (text: string) => string;

/**
 * Creates a branch with the agent's commits in which only messages and names differ. What GitHub
 * acts on is disabled in the messages, because it works in commits, too. Author and committer are the
 * factory, because the agent could use any name. Files, order and dates stay the same. Signatures are
 * dropped, because they no longer fit.
 */
export function rewriteCommits(
  git: Git,
  run: Run,
  from: string,
  to: string,
): UpdateIds {
  const newIds = new Map<string, string>();
  const updateIds: UpdateIds = (text) =>
    text.replaceAll(/(?<![0-9a-z])[0-9a-f]{7,40}(?![0-9a-z])/g, (id) => {
      const matches =
        id.length === 40
          ? [id].filter((old) => newIds.has(old))
          : [...newIds.keys()].filter((old) => old.startsWith(id));
      const [match = ""] = matches;
      return matches.length === 1
        ? (newIds.get(match)?.slice(0, id.length) ?? id)
        : id;
    });

  const range = `${run.startCommit}..refs/heads/${from}`;
  // Parents come first, so their new ids are known.
  const ids = git("rev-list", "--reverse", "--topo-order", range).split("\n");
  for (const id of ids.filter(Boolean)) {
    const commit = git.raw(["cat-file", "commit", id]);
    const headerEnd = commit.indexOf("\n\n");
    if (headerEnd < 0) throw new Error("A commit has no message.");
    const header = commit.subarray(0, headerEnd).toString("latin1").split("\n");
    const encoding = header.find((line) => line.startsWith("encoding "));
    const message = decode(
      commit.subarray(headerEnd + 2),
      encoding?.slice("encoding ".length),
    );
    const newHeader = header
      .filter((line) => /^(tree|parent|author|committer) /.test(line))
      .map((line) =>
        line
          .replace(
            /^parent (.*)$/,
            (_, parent: string) => `parent ${newIds.get(parent) ?? parent}`,
          )
          // What follows the address is the date.
          .replace(
            /^(author|committer) .*>/,
            `$1 ${AUTHOR.name} <${AUTHOR.email}>`,
          ),
      );
    const rewritten = Buffer.concat([
      Buffer.from(`${newHeader.join("\n")}\n\n`, "latin1"),
      Buffer.from(agentCommitMessage(updateIds(message))),
    ]);
    newIds.set(
      id,
      git
        .raw(["hash-object", "-t", "commit", "-w", "--stdin"], rewritten)
        .toString()
        .trim(),
    );
  }
  const last = git("rev-parse", `refs/heads/${from}`);
  git("update-ref", `refs/heads/${to}`, newIds.get(last) ?? last);
  return updateIds;
}

/** The rewritten message is always UTF-8, git's default. */
function decode(message: Buffer, encoding = "utf-8"): string {
  try {
    return new TextDecoder(encoding).decode(message);
  } catch {
    // An encoding that does not exist.
    return message.toString("latin1");
  }
}

/**
 * Searches everything that these branches add to the starting commit: contents of all files in all
 * commits, file names, messages and authors, including what a later commit removes.
 */
export async function findCredentialsInCommits(
  git: Git,
  run: Run,
  branches: string[],
): Promise<Credential[]> {
  const objects = git(
    "rev-list",
    "--objects",
    "--no-object-names",
    ...branches.map((branch) => `refs/heads/${branch}`),
    "--not",
    run.startCommit,
  );
  const search = searchCredentials();
  await git.stream(
    ["cat-file", "--batch", "--buffer"],
    `${objects}\n`,
    (part) => search.add(part),
  );
  return search.found();
}
