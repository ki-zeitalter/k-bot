// Talks to fal.ai: https://fal.ai/docs/documentation/model-apis/inference/queue
import { setTimeout as sleep } from "node:timers/promises";
import { isObject, type JsonObject } from "../factory/json-files.ts";
import type { Generator } from "./generators.ts";

/** Other addresses are for tests. */
const QUEUE = process.env["FAL_QUEUE_URL"] ?? "https://queue.fal.run";
const API = process.env["FAL_API_URL"] ?? "https://api.fal.ai/v1";

/** Where fal.ai tells how a request is doing. */
export type Tracking = { statusUrl: string; responseUrl: string };
export type ResultFile = { name: string; url: string };

/** The request is over and has no result. */
export class RequestFailed extends Error {
  /** fal.ai does not bill its own errors, nor requests that never reached its queue. */
  readonly isFree: boolean;
  /** The model ran, or refused the input. Whether that is free depends on the model. */
  readonly isResultOfModel: boolean;

  constructor(message: string, isFree: boolean, isResultOfModel = false) {
    super(message);
    this.isFree = isFree;
    this.isResultOfModel = isResultOfModel;
  }
}

/** Without a connection, the status is 0, and `code` says why. */
type Answer = { status: number; body: JsonObject; code?: string };

const FIRST_PAUSE = 250;
const LONGEST_PAUSE = 5000;
/** Failures in a row, not of the request, but of asking how it is doing. */
const MAX_FAILURES = 5;

/** No connection was made, so nothing was sent. */
const NOT_CONNECTED = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"];

const codeOf = (error: unknown) =>
  error instanceof Error && isObject(error.cause)
    ? String(error.cause["code"])
    : "no connection";

async function readJson(response: Response): Promise<JsonObject> {
  try {
    const body: unknown = await response.json();
    return isObject(body) ? body : {};
  } catch {
    return {};
  }
}

/** One line per invalid field, such as "seed: Not a number". */
function describeErrors(errors: unknown): string {
  if (typeof errors === "string") return errors;
  if (!Array.isArray(errors)) return "It does not say why.";
  return errors
    .filter(isObject)
    .map(({ loc, msg }) => {
      const field = Array.isArray(loc) ? loc.slice(1).join(".") : "";
      return field ? `${field}: ${String(msg)}` : String(msg);
    })
    .join("\n");
}

/** Without a key, `queue` is the factory's relay (scripts/factory/asset-relay/), which has its own. */
function connect(queue: string, key?: string) {
  const service = key ? "fal.ai" : "The relay";

  /** The errors of `fetch` may contain the key, so they are not passed on. */
  async function call(url: string, body?: JsonObject): Promise<Answer> {
    try {
      const response = await fetch(url, {
        method: body ? "POST" : "GET",
        headers: {
          ...(key && { Authorization: `Key ${key}` }),
          "Content-Type": "application/json",
        },
        ...(body && { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await readJson(response) };
    } catch (error) {
      return { status: 0, body: {}, code: codeOf(error) };
    }
  }

  function describe({ status, body, code }: Answer): string {
    if (code) return `${service} cannot be reached: ${code}`;
    const errors = describeErrors(body["detail"]);
    return key
      ? `fal.ai answered with status ${status}: ${errors}`.replaceAll(
          key,
          "<key>",
        )
      : errors;
  }

  /** Reads something about a request that fal.ai has. `isPassing` tells whether to try again. */
  async function read(
    url: string,
    isPassing: (answer: Answer) => boolean = ({ status }) => status >= 500,
  ) {
    for (let failures = 1, pause = FIRST_PAUSE; ; failures += 1, pause *= 2) {
      const answer = await call(url);
      if (answer.status === 404)
        throw new RequestFailed(
          `${service} no longer has this request or its result.`,
          false,
        );
      if (answer.status !== 0 && !isPassing(answer)) return answer;
      if (failures === MAX_FAILURES) throw new Error(describe(answer));
      await sleep(pause);
    }
  }

  return {
    /** The price in US dollars, if fal.ai knows all of it. Throws if the request is invalid. */
    async estimate(
      model: string,
      input: JsonObject,
    ): Promise<number | undefined> {
      const { body } = await call(`${API}/models/pricing/estimate`, {
        items: [{ endpoint_id: model, input }],
      });
      const items: unknown = body["items"];
      const item: unknown = Array.isArray(items) ? items[0] : undefined;
      if (!isObject(item)) return undefined;
      const { error } = item;
      if (isObject(error) && error["type"] === "invalid_input")
        throw new Error(
          `fal.ai would refuse this request:\n${describeErrors(error["errors"])}`,
        );
      if (item["status"] !== "complete") return undefined;
      const price = Number(item["cost_total"] ?? item["cost_subtotal"] ?? NaN);
      return Number.isFinite(price) ? price : undefined;
    },

    /** Any error but `RequestFailed` means that fal.ai may have the request. */
    async send(model: string, input: JsonObject): Promise<Tracking> {
      const answer = await call(`${queue}/${model}`, input);
      const { status, body, code } = answer;
      const isRefused = status >= 400 && status < 500;
      if (isRefused || NOT_CONNECTED.includes(code ?? ""))
        throw new RequestFailed(describe(answer), true);
      const statusUrl = String(body["status_url"]);
      const responseUrl = String(body["response_url"]);
      // The key is sent to these addresses, if there is one.
      if (
        ![statusUrl, responseUrl].every(
          (url) => URL.parse(url)?.origin === new URL(queue).origin,
        )
      )
        throw new Error(describe(answer));
      return { statusUrl, responseUrl };
    },

    /** Any error but `RequestFailed` means that the result may still come. */
    async waitForResult({
      statusUrl,
      responseUrl,
    }: Tracking): Promise<JsonObject> {
      let hasFailed = false;
      for (
        let pause = FIRST_PAUSE;
        ;
        pause = Math.min(pause * 1.5, LONGEST_PAUSE)
      ) {
        const answer = await read(statusUrl);
        const { status, body } = answer;
        if (status >= 400) throw new Error(describe(answer));
        hasFailed = Boolean(body["error"]);
        if (body["status"] === "COMPLETED") break;
        await sleep(pause);
      }
      // The answer to a failed request has the status and the details of its error. Without them, the
      // error is one on the way, and does not say whether the request is billed.
      const answer = await read(
        responseUrl,
        ({ status, body }) => status >= 500 && !(hasFailed && body["detail"]),
      );
      const { status, body } = answer;
      if (status === 200 && !hasFailed) return body;
      // Such as a key that has expired meanwhile
      if (!hasFailed && status !== 422) throw new Error(describe(answer));
      throw new RequestFailed(describe(answer), status >= 500, true);
    },
  };
}

export type Fal = ReturnType<typeof connect>;

export const connectToFal = (key: string): Fal => connect(QUEUE, key);

/** The relay answers like fal.ai's queue, but has no estimates. */
export const connectToRelay = (url: string): Fal =>
  connect(url.replace(/\/$/, ""));

/** Whether a failed request is not billed. */
export const isFree = (
  error: RequestFailed,
  { failuresAreFree }: Generator,
): boolean =>
  error.isFree || (error.isResultOfModel && failuresAreFree === true);

/** All files of a result, named after their place in it, such as `images.0.png`. */
export function listFiles(result: JsonObject): ResultFile[] {
  const files = new Map<string, string>();
  function visit(value: unknown, path: string[]) {
    if (typeof value !== "object" || value === null) return;
    const url: unknown = "url" in value ? value.url : undefined;
    if (typeof url === "string" && URL.canParse(url)) {
      const extension = /\.\w+$/.exec(new URL(url).pathname)?.[0] ?? "";
      const name = path.join(".").replaceAll(/[^\w.-]/g, "_");
      // Meshy names the same file in several places.
      if (!files.has(url)) files.set(url, `${name}${extension}`);
      return;
    }
    for (const [key, child] of Object.entries(value))
      visit(child, [...path, key]);
  }
  visit(result, []);
  return [...files].map(([url, name]) => ({ url, name }));
}

export async function download({ name, url }: ResultFile) {
  const response = await fetch(url).catch(() => undefined);
  if (response && [404, 410].includes(response.status))
    throw new RequestFailed(`fal.ai no longer has ${name}.`, false);
  if (!response?.ok) throw new Error(`${name} could not be downloaded.`);
  return { name, content: new Uint8Array(await response.arrayBuffer()) };
}
