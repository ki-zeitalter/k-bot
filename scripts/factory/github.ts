import { requireEnv } from "./actions.ts";
import { forLog } from "./log.ts";
import type { Actor } from "./trusted-authors.ts";

export type GitHub = ReturnType<typeof connectToGitHub>;

/** What tickets and comments have in common. `editor` and `lastEditedAt` are about the body only. */
export type Text = {
  author: Actor;
  createdAt: string;
  editor: Actor;
  lastEditedAt: string | null;
  body: string;
};
const TEXT =
  "author { type: __typename login } createdAt editor { type: __typename login } lastEditedAt body";

type Rename = { createdAt: string; actor: Actor };
export type Parent = Text & {
  number: number;
  title: string;
  timelineItems: { nodes: Rename[] };
};
export type Ticket = Text & { title: string; parent: Parent | null };
const TICKET = `${TEXT} title parent {
  number title ${TEXT}
  timelineItems(last: 1, itemTypes: [RENAMED_TITLE_EVENT]) {
    nodes { ... on RenamedTitleEvent { createdAt actor { type: __typename login } } }
  }
}`;

/** A ticket in a list. */
export type ListedTicket = Text & {
  number: number;
  title: string;
  state: "OPEN" | "CLOSED";
  /** Tickets closed long ago may have none. */
  stateReason: "COMPLETED" | "NOT_PLANNED" | "DUPLICATE" | "REOPENED" | null;
  closedAt: string | null;
  /** When it was renamed or got a label, oldest first. */
  events: TicketEvent[];
};

/** One saved version of a body. Despite its name, `diff` is the whole text. */
export type Edit = { editedAt: string; editor: Actor; diff: string | null };

export type TicketEvent =
  | (Rename & {
      type: "RenamedTitleEvent";
      previousTitle: string;
      currentTitle: string;
    })
  | (Rename & { type: "LabeledEvent"; label: { name: string } });

export type Blocker = {
  number: number;
  state: "OPEN" | "CLOSED";
  repository: { nameWithOwner: string };
};

const EVENTS = {
  field: "timelineItems",
  arguments: "itemTypes: [RENAMED_TITLE_EVENT, LABELED_EVENT]",
  fields: `nodes {
    type: __typename
    ... on RenamedTitleEvent { createdAt actor { type: __typename login } previousTitle currentTitle }
    ... on LabeledEvent { createdAt actor { type: __typename login } label { name } }
  }`,
};

/** A GraphQL list with its arguments and its fields, `nodes` included. */
type List = { field: string; arguments?: string; fields: string };

type Page<Node> = {
  /** Only if the query asks for it. */
  totalCount?: number;
  nodes: (Node | null)[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};

/** One page of a list, from the cursor in `$after` on. */
const asPage = (list: List) =>
  `page: ${list.field}(first: 100, after: $after${list.arguments ? `, ${list.arguments}` : ""}) { ${list.fields} pageInfo { hasNextPage endCursor } }`;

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
    {
      url = base + path,
      mayBeMissing = false,
    }: { url?: string; mayBeMissing?: boolean } = {},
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
    if (!response.ok && !(mayBeMissing && response.status === 404))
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
      { url: requireEnv("GITHUB_GRAPHQL_URL") },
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
    name: string,
    fields: string,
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

  /** Reads all pages of a list that belongs to a ticket. */
  const queryTicketList = <Node>(ticket: number, name: string, list: List) =>
    readAllPages<Node>(name, async (after) => {
      const { page } = await queryTicket<{ page: Page<Node> }>(
        ticket,
        name,
        asPage(list),
        after,
      );
      return page;
    });

  /** When a ticket was renamed or got a label, oldest first. */
  const readEvents = (ticket: number) =>
    queryTicketList<TicketEvent>(ticket, "Events", EVENTS);

  return {
    // What belongs to a ticket needs `issues: read`.

    /** A ticket and its direct parent, as they are now. */
    ticket: (ticket: number) => queryTicket<Ticket>(ticket, "Ticket", TICKET),

    /** All versions of a ticket's body, newest first; empty if it was never edited. */
    edits: (ticket: number) =>
      queryTicketList<Edit>(ticket, "Edits", {
        field: "userContentEdits",
        fields: "nodes { editedAt editor { type: __typename login } diff }",
      }),

    events: readEvents,

    comments: (ticket: number) =>
      queryTicketList<Text>(ticket, "Comments", {
        field: "comments",
        fields: `nodes { ${TEXT} }`,
      }),

    /** The tickets that a ticket is blocked by, open or closed. */
    blockers: (ticket: number) =>
      queryTicketList<Blocker>(ticket, "Blockers", {
        field: "blockedBy",
        fields:
          "totalCount nodes { number state repository { nameWithOwner } }",
      }),

    subIssues: (ticket: number) =>
      queryTicketList<{ number: number }>(ticket, "SubIssues", {
        field: "subIssues",
        fields: "totalCount nodes { number }",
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
          asPage({
            field: "pullRequests",
            arguments: "states: OPEN, headRefName: $branch",
            fields: "totalCount nodes { url isCrossRepository }",
          }),
          "$branch: String!, $after: String",
          { branch, after },
        );
        return page;
      });
      return pullRequests
        .filter(({ isCrossRepository }) => !isCrossRepository)
        .map(({ url }) => url);
    },

    /** The names of a ticket's labels. */
    async labels(ticket: number): Promise<string[]> {
      const labels = await queryTicketList<{ name: string }>(ticket, "Labels", {
        field: "labels",
        fields: "totalCount nodes { name }",
      });
      return labels.map(({ name }) => name);
    },

    /** All tickets, or those with a label or a state, oldest first. PRs are not among them. */
    async tickets(
      filter: { label?: string; state?: ListedTicket["state"] } = {},
    ): Promise<ListedTicket[]> {
      type Node = Omit<ListedTicket, "events"> & {
        timelineItems: Page<TicketEvent>;
      };
      const name = "Tickets";
      const nodes = await readAllPages(name, async (after) => {
        const { page } = await queryRepository<{ page: Page<Node> }>(
          name,
          asPage({
            field: "issues",
            arguments:
              "labels: $labels, states: $states, orderBy: { field: CREATED_AT, direction: ASC }",
            // Without the argument, GitHub does not say that a ticket is a duplicate.
            fields: `totalCount nodes {
              number title state stateReason(enableDuplicate: true) closedAt ${TEXT}
              timelineItems(first: 100, ${EVENTS.arguments}) { ${EVENTS.fields} pageInfo { hasNextPage endCursor } }
            }`,
          }),
          "$labels: [String!], $states: [IssueState!], $after: String",
          {
            ...(filter.label && { labels: [filter.label] }),
            ...(filter.state && { states: [filter.state] }),
            after,
          },
        );
        return page;
      });
      const tickets: ListedTicket[] = [];
      for (const { timelineItems, ...ticket } of nodes) {
        const events = timelineItems.nodes.filter((event) => event !== null);
        const isComplete =
          !timelineItems.pageInfo.hasNextPage &&
          events.length === timelineItems.nodes.length;
        tickets.push({
          ...ticket,
          events: isComplete ? events : await readEvents(ticket.number),
        });
      }
      return tickets;
    },

    /** The open tickets that have a label, oldest first. The first 100 are enough for a queue. */
    async ticketsWith(
      label: string,
    ): Promise<{ number: number; title: string }[]> {
      const query = new URLSearchParams({
        labels: label,
        state: "open",
        sort: "created",
        direction: "asc",
        per_page: "100",
      });
      const response = await request("GET", `/issues?${query.toString()}`);
      const issues: {
        number: number;
        title: string;
        pull_request?: object;
      }[] = JSON.parse(await response.text());
      return issues
        .filter((issue) => !issue.pull_request)
        .map(({ number, title }) => ({ number, title }));
    },

    /** GitHub's time, in whole seconds like all of its times. */
    async now(): Promise<string> {
      const { headers } = await request("GET", "");
      const time = Date.parse(headers.get("date") ?? "");
      if (Number.isNaN(time)) throw new Error("GitHub's answer has no time.");
      return new Date(time).toISOString();
    },

    /** When this Actions run was created. A re-run keeps the time. Needs `actions: read`. */
    async runCreatedAt(): Promise<string> {
      const path = `/actions/runs/${requireEnv("GITHUB_RUN_ID")}`;
      const response = await request("GET", path);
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
      const { html_url }: { html_url: string } = JSON.parse(
        await response.text(),
      );
      return html_url;
    },

    /** Creates a ticket. */
    async createTicket(ticket: {
      title: string;
      body: string;
      labels: string[];
    }): Promise<{ number: number; url: string }> {
      const response = await request("POST", "/issues", ticket);
      const { number, html_url }: { number: number; html_url: string } =
        JSON.parse(await response.text());
      return { number, url: html_url };
    },

    /** Closes a ticket as completed. */
    async closeTicket(ticket: number): Promise<void> {
      await request("PATCH", `/issues/${ticket}`, {
        state: "closed",
        state_reason: "completed",
      });
    },

    /** Writes a comment on a ticket. */
    async comment(ticket: number, body: string): Promise<void> {
      await request("POST", `/issues/${ticket}/comments`, { body });
    },

    /** Removes a label; it is fine if somebody has already removed it. */
    async removeLabel(ticket: number, label: string): Promise<void> {
      await request(
        "DELETE",
        `/issues/${ticket}/labels/${encodeURIComponent(label)}`,
        undefined,
        { mayBeMissing: true },
      );
    },
  };
}
