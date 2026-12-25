import { requireEnv } from "./actions.ts";
import { forLog } from "./log.ts";

export type GitHub = ReturnType<typeof connectToGitHub>;

type Page<Node> = {
  /** Only if the query asks for it. */
  totalCount?: number;
  nodes: (Node | null)[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};

/** The GraphQL field `list`, with its nodes and with `PAGE` among its arguments, as one page. */
const asPage = (list: string) =>
  `page: ${list
    .replace("PAGE", "first: 100, after: $after")
    .replace(/\}$/, "pageInfo { hasNextPage endCursor } }")}`;

/** Reads a whole list. Fails if part of it is missing, because the factory acts on what is not there. */
async function readAllPages<Node>(
  name: string,
  readPage: (after: string | null) => Promise<Page<Node>>,
): Promise<Node[]> {
  const nodes: Node[] = [];
  let after: string | null = null;
  let page: Page<Node>;
  do {
    page = await readPage(after);
    nodes.push(...page.nodes.filter((node) => node !== null));
    after = page.pageInfo.endCursor;
    if (page.nodes.includes(null) || (page.pageInfo.hasNextPage && !after))
      throw new Error(`GitHub's answer to the query ${name} is incomplete.`);
  } while (page.pageInfo.hasNextPage);
  if (page.totalCount !== undefined && page.totalCount !== nodes.length)
    throw new Error(
      `GitHub's answer to the query ${name} has ${nodes.length} of ${page.totalCount} entries.`,
    );
  return nodes;
}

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
        `GitHub answered ${response.status} to ${method} ${path}:\n${forLog(await response.text())}`,
      );
    return response;
  }

  /** Runs a GraphQL query on the repo. `types` declares the variables other than the repo's. */
  async function queryRepository<Fields>(
    name: string,
    fields: string,
    types: string,
    variables: Record<string, unknown>,
  ): Promise<Fields> {
    const [owner, repo] = requireEnv("GITHUB_REPOSITORY").split("/");
    const response = await request(
      "POST",
      `the query ${name}`,
      {
        operationName: name,
        query: `query ${name}($owner: String!, $repo: String!, ${types}) { repository(owner: $owner, name: $repo) { ${fields} } }`,
        variables: { owner, repo, ...variables },
      },
      requireEnv("GITHUB_GRAPHQL_URL"),
    );
    const answer: {
      data?: { repository: Fields | null } | null;
      errors?: unknown;
    } = JSON.parse(await response.text());
    const repository = answer.data?.repository;
    // An answer can have both errors and data with gaps, which must not be mistaken for facts.
    if (answer.errors || !repository)
      throw new Error(
        `GitHub did not answer the query ${name}:\n${forLog(JSON.stringify(answer.errors))}`,
      );
    return repository;
  }

  /** Runs a GraphQL query on one ticket. `fields` can use the variable `$after`. */
  async function queryTicket<Fields>(
    ticket: number,
    fields: string,
    name = "Ticket",
    after: string | null = null,
  ): Promise<Fields> {
    const { issue } = await queryRepository<{ issue: Fields | null }>(
      name,
      `issue(number: $number) { ${fields} }`,
      `$number: Int!${fields.includes("$after") ? ", $after: String" : ""}`,
      { number: ticket, after },
    );
    if (!issue)
      throw new Error(`GitHub's answer to the query ${name} has no ticket.`);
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
    queryTicketList: <Node>(ticket: number, name: string, list: string) =>
      readAllPages<Node>(name, async (after) => {
        const { page } = await queryTicket<{ page: Page<Node> }>(
          ticket,
          asPage(list),
          name,
          after,
        );
        return page;
      }),

    /**
     * The URLs of open PRs from a branch of this repo. Anyone can open a PR from a branch of the
     * same name in a fork; those do not count. Needs `pull-requests: read`.
     */
    async openPullRequestsFrom(branch: string): Promise<string[]> {
      const name = "PullRequests";
      const pullRequests = await readAllPages(name, async (after) => {
        const { page } = await queryRepository<{
          page: Page<{ url: string; isCrossRepository: boolean }>;
        }>(
          name,
          asPage(
            "pullRequests(PAGE, states: OPEN, headRefName: $branch) { totalCount nodes { url isCrossRepository } }",
          ),
          "$branch: String!, $after: String",
          { branch, after },
        );
        return page;
      });
      return pullRequests
        .filter(({ isCrossRepository }) => !isCrossRepository)
        .map(({ url }) => url);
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
