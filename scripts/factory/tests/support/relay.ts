import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";

export const REAL_KEY = "the-real-key-of-the-tests";
export const DUMMY_KEY = "dummy-key-of-the-agent";
export const MODEL = "gemini-4-carbon";

type ApiRequest = {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
};
type Answer = (response: ServerResponse) => unknown;

export type Usage = Record<string, number>;

/** An answer of the model in the form of the Gemini API. */
export function modelAnswer(text: string, usageMetadata?: Usage) {
  return {
    candidates: [
      {
        content: { parts: [{ text }], role: "model" },
        finishReason: "STOP",
        index: 0,
      },
    ],
    usageMetadata,
    modelVersion: MODEL,
    responseId: "response-1",
  };
}

/** One event of a streamed answer. */
export function streamEvent(answer: unknown): string {
  return `data: ${JSON.stringify(answer)}\r\n\r\n`;
}

export function answerJson(body: unknown, status = 200): Answer {
  return (response) =>
    response
      .writeHead(status, { "content-type": "application/json; charset=UTF-8" })
      .end(JSON.stringify(body, undefined, 2));
}

/** A stand-in for the Gemini API. It keeps the requests, and answers as the test says. */
export async function startApi(answer: Answer) {
  const requests: ApiRequest[] = [];
  const api = { url: "", requests, answer };
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (part: string) => (body += part));
    request.on("end", () => {
      const { method = "", url = "", headers } = request;
      requests.push({ method, url, headers, body });
      api.answer(response);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (typeof address !== "object" || !address) throw new Error("No port");
  api.url = `http://127.0.0.1:${address.port}`;
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return api;
}

/** Starts the relay as the program that it is, on a day with known prices. */
export async function startRelay(
  apiUrl: string,
  { limit = "9.99", today = "2026-12-26", host = "127.0.0.1" } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "factory-relay-"));
  const reportFile = join(dir, "report.json");
  const setDate = `const now = Date.parse("${today}T12:00:00Z"); Date.now = () => now;`;
  const relay = spawn(
    process.execPath,
    [
      "--import",
      `data:text/javascript,${encodeURIComponent(setDate)}`,
      fileURLToPath(new URL("../../relay/relay.ts", import.meta.url)),
      "--host",
      host,
      "--port",
      "0",
      "--report",
      reportFile,
      "--api",
      apiUrl,
    ],
    {
      env: { FACTORY_MODEL_KEY: REAL_KEY, FACTORY_SPEND_LIMIT_USD: limit },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  for (const stream of [relay.stdout, relay.stderr])
    stream.setEncoding("utf8").on("data", (part: string) => (output += part));
  const ended = once(relay, "exit");
  onTestFinished(async () => {
    relay.kill();
    await ended;
    rmSync(dir, { recursive: true, force: true });
  });

  const readReport = (): { state: string; address: string; port: number } =>
    JSON.parse(readFileSync(reportFile, "utf8"));
  while (!existsSync(reportFile) || readFileSync(reportFile, "utf8") === "") {
    if (relay.exitCode !== null) throw new Error(`No relay: ${output}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const { address, port } = readReport();
  const url = `http://${address}:${port}`;

  return {
    url,
    address,
    state: () => readReport().state,
    /** Everything that the relay wrote to its log and its report. */
    output: () => output + readFileSync(reportFile, "utf8"),
    /** A request like those of the agent. */
    send: (path: string, body?: unknown, options: RequestInit = {}) =>
      fetch(url + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": DUMMY_KEY,
        },
        ...(body !== undefined && {
          body: typeof body === "string" ? body : JSON.stringify(body),
        }),
        ...options,
      }),
  };
}
