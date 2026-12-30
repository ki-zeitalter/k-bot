// A local stand-in for fal.ai: the estimate API, the queue and the files of results. Its answers
// have the shape of recorded ones and of fal.ai's API reference.
import { createServer, type IncomingMessage } from "node:http";
import { text } from "node:stream/consumers";
import { asObject } from "../factory/json-files.ts";

export const KEY = "1234-ab:s3cret";

type Answer = { status: number; body: object };
type Sent = { model: string; input: Record<string, unknown> };

const parse = (json: string) => asObject(JSON.parse(json));

const isAuthorized = (request: IncomingMessage) =>
  request.headers.authorization === `Key ${KEY}`;

const MISSING = { status: 404, body: { detail: "Not found" } };

/** `<file:name.png>` in a result becomes a link to such a file, which contains its own name. */
const withLinks = (result: object, origin: string) =>
  parse(
    JSON.stringify(result).replace(/<file:([^>]+)>/g, `${origin}/files/$1`),
  );

export const IMAGE_RESULT = {
  images: [
    {
      url: "<file:3f482b8b.png>",
      content_type: "image/png",
      file_name: "3f482b8b.png",
      width: 1024,
      height: 1024,
    },
  ],
  description: "",
};

export async function startFal() {
  const fal = {
    origin: "",
    /** Price in US dollars, or the type of the error for a request without one. */
    estimate: "not_supported" as number | string,
    /** Answers instead of the estimate API. */
    estimateAnswer: undefined as Answer | undefined,
    /** Answers instead of accepting a request. "cut off" takes it, but loses the connection. */
    submitAnswer: undefined as Answer | "cut off" | undefined,
    /** What a status request says before the request is complete. */
    isRunning: false,
    result: { status: 200, body: IMAGE_RESULT } as Answer,
    statusRequests: 0,
    /** Files cannot be downloaded. */
    filesFail: false,
    /** All requests that reached the queue. */
    sent: [] as Sent[],
    estimated: [] as Sent[],
    close: () => {},
  };

  function answerEstimate(body: string): Answer {
    if (fal.estimateAnswer) return fal.estimateAnswer;
    // The real one refuses files inside a request.
    if (body.includes("data:"))
      return { status: 403, body: { error: { message: "Forbidden" } } };
    const { items } = parse(body);
    if (!Array.isArray(items) || items.length !== 1)
      throw new Error("The estimate is for one request");
    const { endpoint_id: model, input } = asObject(items[0]);
    fal.estimated.push({ model: String(model), input: asObject(input) });
    const price =
      typeof fal.estimate === "number"
        ? {
            status: "complete",
            cost_total: fal.estimate.toFixed(9),
            error: null,
          }
        : {
            status: "unavailable",
            cost_total: null,
            error: {
              type: fal.estimate,
              message: "No estimate.",
              errors: [{ loc: ["body", "seed"], msg: "Not a number" }],
            },
          };
    return {
      status: 200,
      body: {
        currency: "USD",
        items: [{ ...price, cost_subtotal: price.cost_total, warnings: [] }],
      },
    };
  }

  function answerQueue(path: string, body: string): Answer | "cut off" {
    const request = /^(\/.+\/requests\/\d+)(\/status)?$/.exec(path);
    if (!request) {
      if (fal.submitAnswer && fal.submitAnswer !== "cut off")
        return fal.submitAnswer;
      const model = path.slice(1);
      fal.sent.push({ model, input: parse(body) });
      if (fal.submitAnswer) return fal.submitAnswer;
      // Only owner and app are in these links, not the whole model ID.
      const app = model.split("/").slice(0, 2).join("/");
      const url = `${fal.origin}/${app}/requests/${fal.sent.length}`;
      return {
        status: 200,
        body: {
          status: "IN_QUEUE",
          request_id: String(fal.sent.length),
          response_url: url,
          status_url: `${url}/status`,
        },
      };
    }
    if (fal.result.status === 404) return MISSING;
    if (!request[2])
      return {
        status: fal.result.status,
        body: withLinks(fal.result.body, fal.origin),
      };
    fal.statusRequests += 1;
    if (fal.isRunning) return { status: 202, body: { status: "IN_PROGRESS" } };
    return {
      status: 200,
      body: {
        status: "COMPLETED",
        error: fal.result.status === 200 ? null : "The request failed",
      },
    };
  }

  const server = createServer((request, response) => {
    void text(request).then((body) => {
      const path = request.url ?? "";
      if (path.startsWith("/files/")) {
        response.statusCode = fal.filesFail ? 500 : 200;
        response.end(path.slice("/files/".length));
        return;
      }
      let answer: Answer | "cut off";
      if (!isAuthorized(request))
        answer = { status: 401, body: { detail: "Bad credentials" } };
      else if (path.startsWith("/v1/models/pricing/estimate"))
        answer = answerEstimate(body);
      else answer = answerQueue(path, body);
      if (answer === "cut off") {
        request.socket.destroy();
        return;
      }
      response.statusCode = answer.status;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (typeof address !== "object" || !address) throw new Error("No port");
  fal.origin = `http://127.0.0.1:${address.port}`;
  fal.close = () => {
    server.closeAllConnections();
    server.close();
  };
  return fal;
}
