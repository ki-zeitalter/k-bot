import { createServer } from "node:http";

export const REPOSITORY = "ki-zeitalter/k-bot";
export const READ_TOKEN = "read-only-token";
export const APP_TOKEN = "app-token";

export type Ticket = { number: number; title: string; body: string | null };

type Handler = (
  match: string[],
  body: Record<string, string>,
) => { status: number; body?: unknown };

/**
 * A recording fake of the GitHub API. Its state is public, so tests arrange and assert on it
 * directly. Like GitHub, it lets only the App's token write, and refuses a PR without a branch or
 * title, or with a text that is too long.
 */
export async function startFakeGitHub(branchExists: (name: string) => boolean) {
  const state = {
    /** Tickets as they are now, which may differ from the label event. */
    tickets: new Map<number, Ticket>(),
    labels: new Map<number, string[]>(),
    comments: [] as { ticket: number; body: string }[],
    pullRequests: [] as {
      title: string;
      body: string;
      head: string;
      base: string;
    }[],
    /** Requests that no route below answers. A test helper fails the run if there are any. */
    unknownRequests: [] as string[],
  };

  const routes: [method: string, path: RegExp, handler: Handler][] = [
    [
      "GET",
      /^\/issues\/(\d+)$/,
      ([number]) => {
        const ticket = state.tickets.get(Number(number));
        return ticket ? { status: 200, body: ticket } : { status: 404 };
      },
    ],
    [
      "DELETE",
      /^\/issues\/(\d+)\/labels\/([^/]+)$/,
      ([number, encodedLabel]) => {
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
        if (!branchExists(head) || !branchExists(base)) return { status: 422 };
        if (title === "" || Array.from(title).length > 256)
          return { status: 422 };
        if (Array.from(body).length > 65_536) return { status: 422 };
        state.pullRequests.push({ title, body, head, base });
        const number = 1000 + state.pullRequests.length;
        const html_url = `https://github.com/${REPOSITORY}/pull/${number}`;
        return { status: 201, body: { number, html_url } };
      },
    ],
  ];

  function respond(
    method: string,
    url: string,
    token: string,
    body: string,
  ): ReturnType<Handler> {
    const prefix = `/repos/${REPOSITORY}`;
    const path = url.startsWith(prefix) ? url.slice(prefix.length) : "";
    for (const [routeMethod, pattern, handler] of routes) {
      const match = pattern.exec(path);
      if (routeMethod !== method || !match) continue;
      if (method !== "GET" && token !== APP_TOKEN) return { status: 403 };
      const fields: Record<string, string> = JSON.parse(body || "{}");
      return handler(match.slice(1), fields);
    }
    state.unknownRequests.push(`${method} ${url}`);
    return { status: 404 };
  }

  const server = createServer((request, response) => {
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

  return {
    ...state,
    url: `http://127.0.0.1:${address.port}`,
    stop() {
      server.close();
      server.closeAllConnections();
    },
  };
}
