import { requireEnv } from "./actions.ts";
import { forLog } from "./log.ts";

/** The GitHub API as far as the factory uses it, for the repo and token of this Actions step. */
export function connectToGitHub() {
  const base = `${requireEnv("GITHUB_API_URL")}/repos/${requireEnv("GITHUB_REPOSITORY")}`;
  const token = requireEnv("GITHUB_TOKEN");

  async function request(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Response> {
    const response = await fetch(base + path, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok && response.status !== 404)
      throw new Error(
        `GitHub answered ${response.status} to ${method} ${path}:\n${forLog(await response.text())}`,
      );
    return response;
  }

  return {
    /** Opens a PR and returns its URL. */
    async openPullRequest(pullRequest: {
      title: string;
      body: string;
      head: string;
      base: string;
    }): Promise<string> {
      const response = await request("POST", "/pulls", pullRequest);
      if (!response.ok) throw new Error("GitHub did not open the PR: 404");
      const { html_url }: { html_url: string } = JSON.parse(
        await response.text(),
      );
      return html_url;
    },

    /** Writes a comment on a ticket. */
    async comment(ticket: number, body: string): Promise<void> {
      const path = `/issues/${ticket}/comments`;
      const response = await request("POST", path, { body });
      if (!response.ok) throw new Error("GitHub did not add the comment: 404");
    },

    /** Removes a label; it is fine if somebody has already removed it. */
    async removeLabel(ticket: number, label: string): Promise<void> {
      await request(
        "DELETE",
        `/issues/${ticket}/labels/${encodeURIComponent(label)}`,
      );
    },
  };
}
