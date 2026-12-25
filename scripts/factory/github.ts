import { requireEnv } from "./actions.ts";

export type GitHub = ReturnType<typeof connectToGitHub>;

type Page<Node> = {
  nodes: Node[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};

/** The GitHub API as far as the factory uses it, for the repo and token of this Actions step. */
export function connectToGitHub() {
  const base = `${requireEnv("GITHUB_API_URL")}/repos/${requireEnv("GITHUB_REPOSITORY")}`;
  const token = requireEnv("GITHUB_TOKEN");

  async function request(
    method: string,
    path: string,
    body?: unknown,
    url = base + path,
  ): Promise<Response> {
    const response = await fetch(url, {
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
        `GitHub answered ${response.status} to ${method} ${path}: ${await response.text()}`,
      );
    return response;
  }

  /** Runs a GraphQL query on one ticket. `fields` can use the variable `$after`. */
  async function queryTicket<Fields>(
    ticket: number,
    fields: string,
    name = "Ticket",
    after: string | null = null,
  ): Promise<Fields> {
    const [owner, repo] = requireEnv("GITHUB_REPOSITORY").split("/");
    const parameters = `$owner: String!, $repo: String!, $number: Int!${fields.includes("$after") ? ", $after: String" : ""}`;
    const response = await request(
      "POST",
      `the query ${name}`,
      {
        operationName: name,
        query: `query ${name}(${parameters}) { repository(owner: $owner, name: $repo) { issue(number: $number) { ${fields} } } }`,
        variables: { owner, repo, number: ticket, after },
      },
      requireEnv("GITHUB_GRAPHQL_URL"),
    );
    const answer: {
      data?: { repository: { issue: Fields | null } | null };
      errors?: unknown;
    } = JSON.parse(await response.text());
    const issue = answer.data?.repository?.issue;
    // An answer can have both errors and data with gaps, which must not be mistaken for facts.
    if (answer.errors || !issue)
      throw new Error(
        `GitHub did not answer the query ${name}: ${JSON.stringify(answer.errors)}`,
      );
    return issue;
  }

  return {
    /** Reads fields of one ticket. Needs `issues: read`. */
    queryTicket: <Fields>(ticket: number, fields: string) =>
      queryTicket<Fields>(ticket, fields),

    /**
     * Reads all pages of a list that belongs to a ticket. `list` is the GraphQL field with its
     * nodes, and with `PAGE` among its arguments. Needs `issues: read`.
     */
    async queryTicketList<Node>(
      ticket: number,
      name: string,
      list: string,
    ): Promise<Node[]> {
      const fields = `page: ${list
        .replace("PAGE", "first: 100, after: $after")
        .replace(/\}$/, "pageInfo { hasNextPage endCursor } }")}`;
      const nodes: Node[] = [];
      let after: string | null = null;
      do {
        const { page }: { page: Page<Node> } = await queryTicket(
          ticket,
          fields,
          name,
          after,
        );
        nodes.push(...page.nodes);
        after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
      } while (after);
      return nodes;
    },

    /** When this Actions run was created. A re-run keeps the time. Needs `actions: read`. */
    async runCreatedAt(): Promise<string> {
      const path = `/actions/runs/${requireEnv("GITHUB_RUN_ID")}`;
      const response = await request("GET", path);
      if (!response.ok) throw new Error(`GitHub does not know ${path}`);
      const run: { created_at: string } = JSON.parse(await response.text());
      return run.created_at;
    },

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
