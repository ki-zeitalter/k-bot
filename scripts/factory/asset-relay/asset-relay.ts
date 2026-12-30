// The relay between an agent and fal.ai. It alone holds the factory's fal.ai key, passes on only
// requests that `requests.ts` allows, and refuses further ones at the asset limit of the run.
//
//     node scripts/factory/asset-relay/asset-relay.ts --port <port> --report <file> [--host <address>]
//
// - Settings, as variables: FACTORY_FAL_KEY and FACTORY_ASSET_LIMIT_USD.
// - `--host` is the address it listens on, by default only this machine. In a container of its own it
//   needs `0.0.0.0`. It speaks HTTP, because the key is not on this part of the way.
// - `--report` is a file that the agent must not be able to reach. The relay writes it once it accepts
//   requests, and again when it refuses one because of the limit; `../relay/report.ts` describes it.
// - The agent runs `scripts/assets/generate.ts` with the relay's address as ASSET_RELAY_URL. To the
//   script, the relay looks like fal.ai's queue, but the links in its answers lead to the relay.
// - It runs until SIGTERM, and one relay serves one run: a restart would forget what was spent.
// - Neither its log nor its answers contain the key, prices, totals or the limit. Its log contains no
//   text of the agent or of fal.ai either.
import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { parseArgs } from "node:util";
import { connectToFal, RequestFailed } from "../../assets/fal.ts";
import { toMicros } from "../../assets/spending.ts";
import { requireEnv } from "../actions.ts";
import type { JsonObject } from "../json-files.ts";
import { listen, readAll } from "../relay/http.ts";
import type { RelayReport } from "../relay/report.ts";
import { writeJson } from "../run-files.ts";
import { readRequest, Refusal, type AssetRequest } from "./requests.ts";
import { followRequest, type SentRequest } from "./sent-requests.ts";

const { values: options } = parseArgs({
  options: {
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string" },
    report: { type: "string" },
  },
});
if (!options.report || !options.port)
  throw new Error("The relay needs --port and --report.");
const reportFile = options.report;

// A pasted key may end with a line end.
const key = requireEnv("FACTORY_FAL_KEY").trim();
if (!key) throw new Error("FACTORY_FAL_KEY is blank.");
const dollars = Number(requireEnv("FACTORY_ASSET_LIMIT_USD"));
if (!(dollars > 0 && Number.isFinite(dollars)))
  throw new Error("FACTORY_ASSET_LIMIT_USD is not a valid amount.");
const limit = toMicros(dollars);
const fal = connectToFal(key);

let state: RelayReport["state"] = "working";
/** The maximum prices of all requests but those that are surely not billed. */
let reserved = 0;

/** Checks and books in one go, so that requests at the same time cannot exceed the limit together. */
function reserve(price: number): void {
  if (state === "working" && reserved + price > limit) {
    state = "limit reached";
    writeReport();
  }
  if (state === "limit reached") {
    console.log("Refused: the asset limit of this run is reached.");
    throw new Refusal(
      "The asset limit of this run is reached. The relay sends no further requests.",
      403,
    );
  }
  reserved += price;
}

const sentRequests = new Map<string, SentRequest>();

function sendJson(
  response: ServerResponse,
  status: number,
  body: JsonObject,
): void {
  response
    .writeHead(status, { "content-type": "application/json" })
    // A text of fal.ai may repeat the key.
    .end(JSON.stringify(body).replaceAll(key, "<key>"));
}

/**
 * The maximum of the list is what counts. The estimate, if there is one, only finds requests that are
 * invalid, or that would cost more because the list lacks a rule.
 */
async function checkEstimate(request: AssetRequest): Promise<void> {
  const { model, inputWithoutFiles, maxPrice } = request;
  let estimate: number | undefined;
  try {
    estimate = await fal.estimate(model, inputWithoutFiles);
  } catch (error) {
    throw new Refusal(error instanceof Error ? error.message : String(error));
  }
  if (estimate !== undefined && toMicros(estimate) > maxPrice)
    throw new Refusal(
      "This request would cost more than the model list allows.",
      403,
    );
}

/** Sends a request whose price is reserved. */
async function passOn({ model, input, maxPrice }: AssetRequest) {
  try {
    const tracking = await fal.send(model, input);
    console.log(`${model}: sent`);
    return tracking;
  } catch (error) {
    if (error instanceof RequestFailed) {
      reserved -= maxPrice;
      console.log(`${model}: not accepted`);
      throw new Refusal(error.message);
    }
    console.log(`${model}: unclear whether it was sent`);
    throw new Refusal(
      "The connection to fal.ai broke off. It may have the request, so the relay counts it.",
      502,
    );
  }
}

async function send(path: string, body: string, response: ServerResponse) {
  const request = readRequest(path, body);
  await checkEstimate(request);
  reserve(request.maxPrice);
  const tracking = await passOn(request);
  const { model, generator, maxPrice } = request;
  // Nobody can mistake it for a request of an earlier relay at the same address.
  const id = randomUUID();
  const url = `${ownUrl}/requests/${id}`;
  const sent = followRequest({
    filesUrl: `${url}/files/`,
    fal,
    tracking,
    generator,
    onEnd({ hasFailed, isFree }) {
      if (isFree) reserved -= maxPrice;
      console.log(`${model}: ${hasFailed ? "failed" : "done"}`);
    },
  });
  sentRequests.set(id, sent);
  sendJson(response, 200, { status_url: `${url}/status`, response_url: url });
}

const MISSING = "The relay does not have this.";

/** Like fal.ai, says of a failed request that it is complete, and gives the reason as its result. */
function answerAbout(
  sent: SentRequest,
  rest: string,
  response: ServerResponse,
): void {
  const progress = sent.progress();
  if (rest === "/status") {
    sendJson(response, 200, {
      status: progress.name === "running" ? "IN_PROGRESS" : "COMPLETED",
      error: progress.name === "failed" ? "The request failed" : null,
    });
    return;
  }
  if (progress.name === "failed") throw new Refusal(progress.reason, 422);
  if (progress.name !== "done") {
    // The script asks a few times and then gives up, but resumes the request if it is run again.
    sent.resume();
    throw new Refusal("The relay could not get the result from fal.ai.", 502);
  }
  if (!rest) {
    sendJson(response, 200, progress.result);
    return;
  }
  const file = progress.files.get(rest.slice("/files/".length));
  if (!file) throw new Refusal(MISSING, 404);
  response
    .writeHead(200, { "content-type": "application/octet-stream" })
    .end(file);
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const { method, url = "" } = request;
  const body = await readAll(request);
  if (method === "POST") {
    await send(url, body.toString("utf8"), response);
    return;
  }
  const [, id = "", rest = ""] =
    /^\/requests\/([\w-]+)(\/status|\/files\/[\w.-]+)?$/.exec(url) ?? [];
  const sent = method === "GET" ? sentRequests.get(id) : undefined;
  if (!sent) throw new Refusal(MISSING, 404);
  answerAbout(sent, rest, response);
}

const server = createServer((request, response) => {
  // The agent hung up.
  response.on("error", () => {});
  handle(request, response).catch((error: unknown) => {
    if (error instanceof Refusal) {
      // Its message may contain text of the agent or of fal.ai.
      console.log(`Answered with status ${error.status}.`);
      sendJson(response, error.status, { detail: error.message });
      return;
    }
    // Without the error's text, which could be anything.
    console.log("A request broke off.");
    if (response.headersSent) response.destroy();
    else sendJson(response, 502, { detail: "The relay could not answer." });
  });
});
const { address, port } = await listen(server, options);
const ownUrl = `http://${address}:${port}`;

function writeReport(): void {
  const content: RelayReport = { state, address, port };
  writeJson(reportFile, content);
}
// As the first process of a container, Node would ignore the signal.
process.on("SIGTERM", () => process.exit());
writeReport();
console.log("The relay accepts requests.");
