import { execFileSync } from "node:child_process";
import type { Scenario } from "../fake-agent.ts";

/** Forms that GitHub acts on, one per line. */
export const ACTIVE_TEXT = [
  "Thanks @octocat, @octo-org/team and (@hubot)",
  "_a_@octocat",
  "Closes #1",
  "close: #1",
  "CLOSED  #1",
  "fix\n#1",
  "Fixes octo-org/octo-repo#1",
  "fixed GH-1",
  "resolve https://github.com/octo-org/octo-repo/issues/1",
  "Resolves: https://github.com/octo-org/octo-repo/pull/1",
  "resolved **#1**",
  "Closes [the bug](https://github.com/octo-org/octo-repo/issues/1)",
  "[skip ci] [ci skip] [no ci] [skip actions] [actions skip] [Skip CI]",
  "",
  "",
  "skip-checks: true",
  "skip-checks:true",
].join("\n");

/** The same, hidden from a search of the Markdown source. */
export const HIDDEN_TEXT = [
  "&#64;octocat &#x40;octocat &commat;octocat &#6&#52;;octocat",
  "<p>&nbsp@octocat &#32@octocat &#64octocat</p>",
  "clos&#101;s #1",
  "closes <!-- not shown --> #1",
  "closes \\#1",
  "closes &num;1",
].join("\n");

/** Must stay as it is. */
export const HARMLESS_TEXT =
  "This fixes the jump; run `npm run lint:fix`, see #7. It may skip CI [no cigar]. Mail: someone@example.com";

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

export const scenario: Scenario = (agent) => {
  agent.commit(`Fixes #1 for @octocat\n\n${ACTIVE_TEXT}`, {
    "one.txt": "One\n",
  });
  const first = git("rev-parse", "HEAD");
  git("checkout", "--quiet", "-b", "side");
  git("config", "user.name", "Zoë @octocat");
  git("config", "user.email", "owner@example.com");
  agent.commit(`Go on after ${first}\n\n${HARMLESS_TEXT}`, {
    "two.txt": "Two\n",
  });
  git("checkout", "--quiet", "-");
  agent.commit("Work on something else", { "three.txt": "Three\n" });
  git("merge", "--quiet", "--no-ff", "--message", "Merge for @octocat", "side");

  agent.writeResult(
    agent.doneResult({
      seams: {
        agreed: [],
        added: [{ seam: ACTIVE_TEXT, reason: ACTIVE_TEXT }],
      },
      assumptions: [ACTIVE_TEXT, `Built in ${first.slice(0, 10)}`],
      openFindings: [HIDDEN_TEXT],
      notes: [HARMLESS_TEXT],
      pullRequest: {
        title: "Fixes #1 and closes: GH-2 for @octocat [skip ci]",
        description: `${ACTIVE_TEXT}\n\n${HIDDEN_TEXT}\n\nhttps://www.npmjs.com/package/@types/node`,
      },
    }),
  );
  return "done";
};
