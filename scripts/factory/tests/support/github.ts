import { verify, type KeyObject } from "node:crypto";
import { createServer } from "node:http";

export const REPOSITORY = "ki-zeitalter/k-bot";
export const READ_TOKEN = "read-only-token";
export const APP_TOKEN = "app-token";

export const TRUSTED_AUTHOR = "code-owner";
/** The factory's own App. */
export const APP = "k-bot-factory[bot]";
export const FINDING_LABEL = "architecture-finding";
export const TRIGGER_LABEL = "factory:implement";
export const MAC_IMPLEMENT_LABEL = "factory:implement-mac";
export const SCAN_LABEL = "factory:scan-mac";

/** A time on the day of the run, such as `11:30` or `11:30:05`. */
export function at(time: string): string {
  return `2026-01-15T${time.padEnd(8, ":00")}Z`;
}
/** When the trigger label is applied, unless a test says otherwise. */
export const LABELLED_AT = at("12:00");

/** Who did something; `null` if GitHub does not know. Names of Apps end with `[bot]`. */
type Account = string | null;

/** Written by the trusted author at 10:00 and never edited, unless given otherwise. */
type Text = { author?: Account; createdAt?: string };

export type Comment = Text & {
  body: string;
  edits?: { at: string; by: Account; body: string }[];
};

/** A ticket as it was created, and what happened to it since. Each list is in order of time. */
export type Ticket = Text & {
  number: number;
  title: string;
  body: string | null;
  edits?: { at: string; by: Account; body: string }[];
  /** GitHub says when and by whom the body was last edited, but lists no edits. */
  editsUnknown?: boolean;
  renames?: { at: string; by: Account; title: string }[];
  /** Every time a label that starts runs was applied: the trigger label, unless given otherwise. */
  triggers?: { at: string; by: Account; label?: string }[];
  parent?: Ticket;
  comments?: Comment[];
  /** `repository` is given if it is not this one. */
  blockedBy?: { number: number; closed?: boolean; repository?: string }[];
  subIssues?: { number: number; closed?: boolean }[];
  /** How it was closed; missing if it is open. */
  closedAs?: string;
  /** Missing if it does not matter when. */
  closedAt?: string;
  /** It is open again. */
  reopened?: boolean;
};

export type PullRequest = {
  title: string;
  body: string;
  head: string;
  base: string;
  /** Closed or merged. */
  closed?: boolean;
  /** The branch is in a fork. */
  fork?: boolean;
};

/** Title and body as they were at a time. */
export function ticketAt(ticket: Ticket, time: string) {
  return {
    number: ticket.number,
    title:
      ticket.renames?.findLast((rename) => rename.at <= time)?.title ??
      ticket.title,
    body:
      ticket.edits?.findLast((edit) => edit.at <= time)?.body ?? ticket.body,
  };
}
const END = at("23:59:59");

/** Like GitHub's GraphQL API, which names Apps without `[bot]`. */
function actor(account: Account) {
  if (account === null) return null;
  return account.endsWith("[bot]")
    ? { type: "Bot", login: account.replace("[bot]", "") }
    : { type: "User", login: account };
}

/** The fields that tickets and comments have in common in the GraphQL API. */
function describeText({ author = TRUSTED_AUTHOR, ...text }: Ticket | Comment) {
  const lastEdit = text.edits?.at(-1);
  return {
    author: actor(author),
    createdAt: text.createdAt ?? at("10:00"),
    editor: lastEdit ? actor(lastEdit.by) : null,
    lastEditedAt: lastEdit?.at ?? null,
    body: lastEdit?.body ?? text.body ?? "",
  };
}

/** Title changes in order of time. */
function renameEvents(ticket: Ticket) {
  return (ticket.renames ?? []).map((rename, index, all) => ({
    type: "RenamedTitleEvent",
    createdAt: rename.at,
    actor: actor(rename.by),
    previousTitle: all[index - 1]?.title ?? ticket.title,
    currentTitle: rename.title,
  }));
}

/** Title changes and labels that start runs, in order of time. */
const listEvents = (ticket: Ticket) =>
  [
    ...renameEvents(ticket),
    ...(ticket.triggers ?? []).map((trigger) => ({
      type: "LabeledEvent",
      createdAt: trigger.at,
      actor: actor(trigger.by),
      label: { name: trigger.label ?? TRIGGER_LABEL },
    })),
  ].toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

/** Answers the factory's queries by their name, with the answers' form taken from the real API. */
const queries: Record<string, (ticket: Ticket) => unknown[] | object> = {
  Ticket: (ticket) => ({
    ...describeText(ticket),
    title: ticketAt(ticket, END).title,
    parent: ticket.parent
      ? {
          number: ticket.parent.number,
          ...describeText(ticket.parent),
          title: ticketAt(ticket.parent, END).title,
          timelineItems: { nodes: renameEvents(ticket.parent).slice(-1) },
        }
      : null,
  }),
  // Newest first. Once a text was edited, its first version is listed as well.
  Edits: (ticket) => {
    if (!ticket.edits?.length || ticket.editsUnknown) return [];
    const { author, createdAt } = describeText(ticket);
    return [
      { editedAt: createdAt, editor: author, diff: ticket.body ?? "" },
      ...ticket.edits.map((edit) => ({
        editedAt: edit.at,
        editor: actor(edit.by),
        diff: edit.body,
      })),
    ].toReversed();
  },
  Events: listEvents,
  Comments: (ticket) => (ticket.comments ?? []).map(describeText),
  Blockers: (ticket) =>
    (ticket.blockedBy ?? []).map(({ number, closed, repository }) => ({
      number,
      state: closed ? "CLOSED" : "OPEN",
      repository: { nameWithOwner: repository ?? REPOSITORY },
    })),
  Labels: () => [],
  SubIssues: (ticket) =>
    (ticket.subIssues ?? []).map(({ number }) => ({ number })),
};

/** Small, so that tests notice if only the first page is read. */
const PAGE_SIZE = 2;

/** The part of a list that starts after a cursor. */
function asPage(list: unknown[], after?: string | null) {
  const start = Number(after ?? 0);
  const end = start + PAGE_SIZE;
  return {
    totalCount: list.length,
    nodes: list.slice(start, end),
    pageInfo: { hasNextPage: end < list.length, endCursor: String(end) },
  };
}

/** One ticket in the list of all tickets. */
const describeListed = (ticket: Ticket) => ({
  number: ticket.number,
  ...describeText(ticket),
  title: ticketAt(ticket, END).title,
  state: ticket.closedAs ? "CLOSED" : "OPEN",
  stateReason: ticket.reopened
    ? "REOPENED"
    : (ticket.closedAs?.toUpperCase() ?? null),
  closedAt: ticket.closedAs ? (ticket.closedAt ?? at("11:30")) : null,
  timelineItems: asPage(listEvents(ticket)),
});

/** The fields of all requests that the factory sends. */
type Fields = {
  title?: string;
  body?: string;
  head?: string;
  base?: string;
  labels?: string[];
  state?: string;
  state_reason?: string;
};

type Handler = (
  match: string[],
  body: Fields,
) => { status: number; body?: unknown };

/**
 * A recording fake of the GitHub API. Its state is public, so tests arrange and assert on it
 * directly. Like GitHub, it lets only the App's token write, and refuses a PR without a branch or
 * title, with a text that is too long, or from a branch that already has an open one.
 */
export async function startFakeGitHub(branchExists: (name: string) => boolean) {
  const state = {
    tickets: new Map<number, Ticket>(),
    labels: new Map<number, string[]>(),
    /** Tickets that the list by label still names although they have lost it: GitHub can lag behind. */
    listedWithoutLabel: new Set<number>(),
    /** When the Actions run was created; a re-run does not change it. */
    runCreatedAt: at("12:00:01"),
    /** What the factory wrote on tickets. */
    comments: [] as { ticket: number; body: string }[],
    /** The factory's and those a test adds. */
    pullRequests: [] as PullRequest[],
    /** Faulty answers to queries, by the query's name: the `page` and `errors` to send instead. */
    faultyAnswers: new Map<string, { page: unknown; errors?: unknown }>(),
    /** How many more tickets GitHub lets the factory create. */
    ticketsLeft: Infinity,
    /** Whether GitHub refuses to open PRs. */
    refusesPullRequests: false,
    /** Whether nothing answers, as without a network. */
    isDown: false,
    /** Whether GitHub refuses to take labels off. */
    keepsLabels: false,
    /** The key of the App, for its proof; and the permissions of the tokens it got. */
    appKey: undefined as KeyObject | undefined,
    appTokens: [] as Record<string, string>[],
    /** What happens elsewhere just before the App gets a token with these permissions. */
    beforeToken: undefined as
      ((permissions: Record<string, string>) => void) | undefined,
    /** Requests that no route below answers. A test helper fails the run if there are any. */
    unknownRequests: [] as string[],
  };

  /** Open PRs from a branch of this name, which includes those from forks. */
  const openPullRequests = (branch: string) =>
    state.pullRequests.filter(({ head, closed }) => head === branch && !closed);
  const urlOf = (pullRequest: PullRequest) =>
    `https://github.com/${REPOSITORY}/pull/${1001 + state.pullRequests.indexOf(pullRequest)}`;

  function answerQuery(request: string): ReturnType<Handler> {
    const {
      operationName,
      variables,
    }: {
      operationName: string;
      variables: {
        number: number;
        branch: string;
        labels?: string[];
        states?: string[];
        after?: string | null;
      };
    } = JSON.parse(request);
    const faulty = state.faultyAnswers.get(operationName);
    if (faulty) {
      const { page, errors } = faulty;
      const repository = { page, issue: { page } };
      return { status: 200, body: { data: { repository }, errors } };
    }
    if (operationName === "PullRequests") {
      const found = openPullRequests(variables.branch).map((pullRequest) => ({
        url: urlOf(pullRequest),
        isCrossRepository: pullRequest.fork ?? false,
      }));
      const page = asPage(found, variables.after);
      return { status: 200, body: { data: { repository: { page } } } };
    }
    if (operationName === "Tickets") {
      const { labels, states, after } = variables;
      const found = [...state.tickets.values()]
        .toSorted((a, b) => a.number - b.number)
        .map((ticket) => describeListed(ticket))
        .filter(
          (ticket) =>
            (!states || states.includes(ticket.state)) &&
            (!labels ||
              labels.some((name) =>
                state.labels.get(ticket.number)?.includes(name),
              )),
        );
      const page = asPage(found, after);
      return { status: 200, body: { data: { repository: { page } } } };
    }
    const query = queries[operationName];
    const ticket = state.tickets.get(variables.number);
    if (!query || !ticket) {
      state.unknownRequests.push(`query ${operationName}`);
      return { status: 200, body: { errors: [{ message: "fake GitHub" }] } };
    }
    let issue = query(ticket);
    if (operationName === "Labels")
      issue = (state.labels.get(ticket.number) ?? []).map((name) => ({ name }));
    if (Array.isArray(issue)) issue = { page: asPage(issue, variables.after) };
    return { status: 200, body: { data: { repository: { issue } } } };
  }

  const routes: [method: string, path: RegExp, handler: Handler][] = [
    [
      "GET",
      /^\/actions\/runs\/4711$/,
      () => ({ status: 200, body: { created_at: state.runCreatedAt } }),
    ],
    [
      "GET",
      /^\/issues\?.*\blabels=([^&]+)/,
      ([encodedLabel]) => {
        const label = decodeURIComponent(encodedLabel ?? "");
        const found = [...state.labels]
          .filter(
            ([number, names]) =>
              !state.tickets.get(number)?.closedAs &&
              (names.includes(label) || state.listedWithoutLabel.has(number)),
          )
          .map(([number]) => ({
            number,
            title: state.tickets.get(number)?.title,
          }));
        // GitHub lists PRs, too.
        return {
          status: 200,
          body: [{ number: 1, pull_request: {} }, ...found],
        };
      },
    ],
    [
      "POST",
      /^\/issues$/,
      (_, { title = "", body = "", labels = [] }) => {
        if (state.ticketsLeft-- <= 0) return { status: 403 };
        if (title === "" || Array.from(title).length > 256)
          return { status: 422 };
        if (body.length > 65_536) return { status: 422 };
        const number = Math.max(...state.tickets.keys()) + 1;
        state.tickets.set(number, { number, title, body, author: APP });
        state.labels.set(number, labels);
        const html_url = `https://github.com/${REPOSITORY}/issues/${number}`;
        return { status: 201, body: { number, html_url } };
      },
    ],
    [
      "PATCH",
      /^\/issues\/(\d+)$/,
      ([number], fields) => {
        const ticket = state.tickets.get(Number(number));
        if (!ticket) return { status: 404 };
        if (fields.state === "closed")
          ticket.closedAs = fields.state_reason ?? "completed";
        return { status: 200, body: {} };
      },
    ],
    [
      "DELETE",
      /^\/issues\/(\d+)\/labels\/([^/]+)$/,
      ([number, encodedLabel]) => {
        if (state.keepsLabels) return { status: 422 };
        const label = decodeURIComponent(encodedLabel ?? "");
        const labels = state.labels.get(Number(number)) ?? [];
        if (!labels.includes(label)) return { status: 404 };
        const remaining = labels.filter((name) => name !== label);
        state.labels.set(Number(number), remaining);
        return { status: 200, body: remaining.map((name) => ({ name })) };
      },
    ],
    [
      "POST",
      /^\/issues\/(\d+)\/comments$/,
      ([number], { body = "" }) => {
        if (!state.tickets.has(Number(number))) return { status: 404 };
        // GitHub's limit for the text of a comment.
        if (body === "" || body.length > 65_536) return { status: 422 };
        state.comments.push({ ticket: Number(number), body });
        return { status: 201, body: { id: state.comments.length } };
      },
    ],
    [
      "POST",
      /^\/pulls$/,
      (_, { title = "", body = "", head = "", base = "" }) => {
        if (state.refusesPullRequests) return { status: 422 };
        if (!branchExists(head) || !branchExists(base)) return { status: 422 };
        if (title === "" || Array.from(title).length > 256)
          return { status: 422 };
        if (Array.from(body).length > 65_536) return { status: 422 };
        if (openPullRequests(head).some(({ fork }) => !fork))
          return { status: 422 };
        const pullRequest = { title, body, head, base };
        state.pullRequests.push(pullRequest);
        return { status: 201, body: { html_url: urlOf(pullRequest) } };
      },
    ],
  ];

  /** Whether the App proves who it is with its key. */
  function isApp(proof: string): boolean {
    const [header, claims, signature = ""] = proof.split(".");
    return (
      state.appKey !== undefined &&
      verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${claims}`),
        state.appKey,
        Buffer.from(signature, "base64url"),
      )
    );
  }

  function answerApp(url: string, body: string): ReturnType<Handler> {
    if (url.endsWith("/installation")) return { status: 200, body: { id: 5 } };
    const { permissions }: { permissions: Record<string, string> } =
      JSON.parse(body);
    state.beforeToken?.(permissions);
    state.appTokens.push(permissions);
    const token = permissions["issues"] === "write" ? APP_TOKEN : READ_TOKEN;
    return { status: 201, body: { token } };
  }

  function respond(
    method: string,
    url: string,
    token: string,
    body: string,
  ): ReturnType<Handler> {
    if (method === "POST" && url === "/graphql") return answerQuery(body);
    const prefix = `/repos/${REPOSITORY}`;
    if (
      [`${prefix}/installation`, "/app/installations/5/access_tokens"].includes(
        url,
      )
    )
      return isApp(token) ? answerApp(url, body) : { status: 401 };
    // For GitHub's time, which is in the header of every answer.
    if (method === "GET" && url === prefix) return { status: 200, body: {} };
    const path = url.startsWith(prefix) ? url.slice(prefix.length) : "";
    for (const [routeMethod, pattern, handler] of routes) {
      const match = pattern.exec(path);
      if (routeMethod !== method || !match) continue;
      if (method !== "GET" && token !== APP_TOKEN) return { status: 403 };
      const fields: Fields = JSON.parse(body || "{}");
      return handler(match.slice(1), fields);
    }
    state.unknownRequests.push(`${method} ${url}`);
    return { status: 404 };
  }

  const server = createServer((request, response) => {
    if (state.isDown) {
      request.socket.destroy();
      return;
    }
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (body += chunk));
    request.on("end", () => {
      const token = (request.headers.authorization ?? "").replace(
        "Bearer ",
        "",
      );
      const answer = respond(
        request.method ?? "",
        request.url ?? "",
        token,
        body,
      );
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer.body ?? { message: "fake GitHub" }));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  if (typeof address !== "object" || !address)
    throw new Error("The fake GitHub has no port.");

  return Object.assign(state, {
    url: `http://127.0.0.1:${address.port}`,
    stop() {
      server.close();
      server.closeAllConnections();
    },
  });
}
