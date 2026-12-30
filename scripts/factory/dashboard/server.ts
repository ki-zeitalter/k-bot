// The dashboard of the factory on the code owner's Mac: a page that shows what the runs are doing. The
// service starts it (watch-tickets.ts); it ends when its input does, so also if the service is killed.
//
// It only reads. Because transcripts may contain anything the agent has seen, it answers only this Mac
// and only its own page, and hides copies of the Google login.
import { readFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { LOGS, readStatus } from "../service-status.ts";
import { hideCredentials } from "../secrets.ts";
import { DASHBOARD_PORT } from "./address.ts";
import { listRuns, readRawLog, readRunView } from "./runs.ts";
import type { State } from "./view.ts";

const FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "page/index.html", type: "text/html" },
  "/page.js": { file: "page/page.js", type: "text/javascript" },
  "/page.css": { file: "page/page.css", type: "text/css" },
};

const HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function send(
  response: ServerResponse,
  status: number,
  type: string,
  body: string,
): void {
  response
    .writeHead(status, { ...HEADERS, "Content-Type": `${type}; charset=utf-8` })
    .end(body);
}

/** In every text, wherever it is from. */
const toJson = (value: unknown) =>
  JSON.stringify(value, (_, part: unknown) =>
    typeof part === "string" ? hideCredentials(part) : part,
  );

const PROBLEM_LINES = 8;

/** The end of the log of a run that could not start. */
function readProblemLog(name: string | undefined): string | undefined {
  if (!name) return undefined;
  try {
    const lines = readFileSync(join(LOGS, name), "utf8").split("\n");
    return lines.filter(Boolean).slice(-PROBLEM_LINES).join("\n");
  } catch {
    // Somebody has cleaned up.
    return undefined;
  }
}

function readState(): State {
  const service = readStatus();
  const problemLog = readProblemLog(service.problem?.log);
  return {
    service: { ...service, ...(problemLog && { problemLog }) },
    ...listRuns(),
  };
}

function answer(path: string, response: ServerResponse): void {
  const page = FILES[path];
  if (page) {
    const url = new URL(page.file, import.meta.url);
    send(response, 200, page.type, readFileSync(url, "utf8"));
    return;
  }
  if (path === "/api/state") {
    send(response, 200, "application/json", toJson(readState()));
    return;
  }
  // The name of a folder, which cannot lead out of the one with all runs.
  const [, id = "", raw] = /^\/api\/runs\/([\w-]+)(\/log)?$/.exec(path) ?? [];
  if (raw) {
    const log = readRawLog(id);
    if (log !== undefined) {
      send(response, 200, "text/plain", hideCredentials(log));
      return;
    }
  } else {
    const run = readRunView(id);
    if (run) {
      send(response, 200, "application/json", toJson(run));
      return;
    }
  }
  send(response, 404, "text/plain", "There is nothing here.");
}

const server = createServer((request, response) => {
  // Other names for this address could belong to a web page that wants to read the answers.
  const host = request.headers.host?.replace(/:\d+$/, "");
  if (host !== "localhost" && host !== "127.0.0.1") {
    send(response, 403, "text/plain", "Use http://localhost.");
    return;
  }
  if (request.method !== "GET") {
    send(response, 405, "text/plain", "This page only shows things.");
    return;
  }
  try {
    answer((request.url ?? "/").replace(/\?.*/, ""), response);
  } catch (error) {
    // For example, a file is just being written. The page asks again.
    console.error(error);
    send(response, 500, "text/plain", "This could not be read.");
  }
});

server.on("error", (error) => {
  console.error(`The dashboard did not start: ${error.message}`);
  process.exit(1);
});
server.listen(DASHBOARD_PORT, "127.0.0.1", () => {
  const address = server.address();
  if (typeof address === "object" && address)
    console.log(`The dashboard is at http://localhost:${address.port}`);
});

process.stdin.on("end", () => process.exit());
process.stdin.on("error", () => process.exit());
process.stdin.resume();
