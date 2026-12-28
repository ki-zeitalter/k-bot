// The relay between an agent and the Gemini API (ADR 0006). It alone holds the model key, passes on
// only plain model calls, adds up what they cost and refuses further calls at the spend limit.
//
//     node scripts/factory/relay/relay.ts --port <port> --report <file> [--host <address>] [--api <url>]
//
// - Settings, as variables: FACTORY_MODEL_KEY and FACTORY_SPEND_LIMIT_USD.
// - `--host` is the address it listens on, by default only this machine. In a container of its own it
//   needs `0.0.0.0`. It speaks HTTP, because the key is not on this part of the way.
// - `--api` is for a stand-in of the Gemini API.
// - `--report` is a file that the agent must not be able to reach. The relay writes it once it accepts
//   calls, and again when it ends the run; `report.ts` describes it.
// - The agent uses `http://<address>:<port>` as the address of the Gemini API, and any text as its key.
//   Any answer, even 403, shows that the relay is reachable.
// - It runs until SIGTERM, and one relay serves one run: a restart would forget what was spent. If it
//   ends by itself, it is broken. The agent then gets no more answers.
// - Its log never contains prompts, answers, the key, amounts or numbers of tokens. The only text of
//   the agent in it is the name of a refused field, if that is a plain word.
import { once } from "node:events";
import {
  createServer,
  request as requestHttp,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { request as requestHttps } from "node:https";
import { networkInterfaces } from "node:os";
import { parseArgs } from "node:util";
import { requireEnv } from "../actions.ts";
import { writeJson } from "../run-files.ts";
import { hideCredential } from "../secrets.ts";
import { API_HOST, readCall, Refusal, type Call } from "./calls.ts";
import { costsOf } from "./costs.ts";
import { createPlaces } from "./places.ts";
import type { RelayReport } from "./report.ts";

const { values: options } = parseArgs({
  options: {
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string" },
    report: { type: "string" },
    api: { type: "string", default: `https://${API_HOST}` },
  },
});
if (!options.report || !options.port)
  throw new Error("The relay needs --port and --report.");
const reportFile = options.report;

// A pasted key may end with a line end.
const key = requireEnv("FACTORY_MODEL_KEY").trim();
const limit = Number(requireEnv("FACTORY_SPEND_LIMIT_USD"));
if (!(limit > 0 && Number.isFinite(limit)))
  throw new Error("FACTORY_SPEND_LIMIT_USD is not a valid amount.");

/**
 * How many paid calls may run at once; the others wait. What they cost is known only at their end, so
 * this is also the number of calls by which a run can exceed the limit.
 */
const MAX_PAID_CALLS = 8;
const paidCalls = createPlaces(MAX_PAID_CALLS);

let state: RelayReport["state"] = "working";
let spent = 0;

function endRun(reason: Exclude<RelayReport["state"], "working">): void {
  if (state !== "working") return;
  state = reason;
  writeReport();
}

function checkSpend(): void {
  if (state === "working" && spent >= limit) endRun("limit reached");
  if (state === "limit reached")
    throw new Refusal("The spend limit of this run is reached.");
  if (state === "usage missing")
    throw new Refusal(
      "The relay ended this run, because the costs of an answer are not known.",
    );
}

async function readAll(stream: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part);
  return Buffer.concat(parts);
}

function sendRefusal(response: ServerResponse, refusal: Refusal): void {
  const { code, message, status } = refusal;
  response
    .writeHead(code, { "content-type": "application/json" })
    .end(JSON.stringify({ error: { code, message, status } }));
}

/** Sends a call to Google and returns the answer once it begins. */
function callGoogle(call: Call): Promise<IncomingMessage> {
  const target = new URL(call.path, options.api);
  const secure = target.protocol === "https:";
  return new Promise((resolve, reject) => {
    let connected = false;
    const outgoing = (secure ? requestHttps : requestHttp)(target, {
      method: call.method,
      headers: {
        "x-goog-api-key": key,
        "content-type": "application/json",
        // The usage has to be readable.
        "accept-encoding": "identity",
      },
      // A new connection for each call: an old one could break off just when it is used again, and
      // then nobody would know whether Google got the call.
      agent: false,
    });
    outgoing.on("socket", (socket) => {
      socket.once(secure ? "secureConnect" : "connect", () => {
        connected = true;
      });
    });
    outgoing.on("response", resolve);
    outgoing.on("error", (error) => {
      if (connected) reject(error);
      else reject(new Refusal("Google is not reachable.", 502, "UNAVAILABLE"));
    });
    outgoing.end(call.body);
  });
}

/** Passes on a good answer while it arrives, and returns it. */
async function passOn(
  answer: IncomingMessage,
  response: ServerResponse,
): Promise<string> {
  response.flushHeaders();
  const parts: Buffer[] = [];
  // To the end even if the agent hangs up, because the answer is paid for anyway.
  for await (const part of answer) {
    parts.push(part);
    if (!response.destroyed) response.write(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

async function answerCall(call: Call, response: ServerResponse): Promise<void> {
  const answer = await callGoogle(call);
  const status = answer.statusCode ?? 502;
  console.log(`${call.name}: ${status}`);
  response.statusCode = status;
  response.setHeader(
    "content-type",
    answer.headers["content-type"] ?? "application/json",
  );
  if (status !== 200) {
    // Google does not charge for errors, but their texts may repeat the key.
    const text = await readAll(answer);
    response.end(hideCredential(text.toString("utf8")));
    return;
  }
  const body = await passOn(answer, response);
  if (call.paidModel) {
    const costs = costsOf(call.paidModel, body);
    if (costs === undefined) {
      console.log("An answer did not say what it used.");
      endRun("usage missing");
    } else spent += costs;
  }
  // Only now, so that the agent's next call finds the new sum.
  response.end();
}

/** For a call that has a place. It may have waited for it. */
async function answerPaidCall(
  call: Call,
  response: ServerResponse,
): Promise<void> {
  if (response.destroyed) {
    console.log("The agent hung up before its call began.");
    return;
  }
  checkSpend();
  try {
    await answerCall(call, response);
  } catch (error) {
    // Google may have done the work, but its costs are not known.
    if (!(error instanceof Refusal)) endRun("usage missing");
    throw error;
  }
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const { method = "", url = "" } = request;
  const body = await readAll(request);
  const call = readCall(method, url, body.toString("utf8"));
  if (call.method === "POST") checkSpend();
  if (call.paidModel) await paidCalls.use(() => answerPaidCall(call, response));
  else await answerCall(call, response);
}

/** The address at which others reach this relay. */
function reachableAddress(): string {
  if (options.host !== "0.0.0.0") return options.host;
  const own = Object.values(networkInterfaces())
    .flat()
    .find((one) => one?.family === "IPv4" && !one.internal);
  if (!own) throw new Error("The relay has no address that others can reach.");
  return own.address;
}

const server = createServer((request, response) => {
  // The agent hung up.
  response.on("error", () => {});
  handle(request, response).catch((error: unknown) => {
    if (error instanceof Refusal) {
      console.log(`Refused: ${error.message}`);
      sendRefusal(response, error);
      return;
    }
    // Without the error's text, which could be anything.
    console.log("A connection broke off.");
    if (response.headersSent) response.destroy();
    else
      sendRefusal(
        response,
        new Refusal("The connection to Google broke off.", 502, "UNAVAILABLE"),
      );
  });
});
server.listen(Number(options.port), options.host);
await once(server, "listening");
const address = server.address();
const port = typeof address === "object" && address ? address.port : 0;

function writeReport(): void {
  const content: RelayReport = { state, address: reachableAddress(), port };
  writeJson(reportFile, content);
}
// As the first process of a container, Node would ignore the signal.
process.on("SIGTERM", () => process.exit());
writeReport();
console.log("The relay accepts calls.");
