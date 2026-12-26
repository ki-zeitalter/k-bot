// Decides which requests of the agent are plain model calls. Everything that is not known here is
// refused. The names in a request can be written `likeThis` or `like_this`; Google accepts both.
import { isObject, type JsonObject } from "../json-files.ts";
import { priceOf } from "./prices.ts";

/** An answer in the form of the Gemini API's errors. */
export class Refusal extends Error {
  readonly code: number;
  readonly status: string;
  constructor(message: string, code = 403, status = "PERMISSION_DENIED") {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** A request to Google, put together from what was checked. */
export type Call = {
  method: "GET" | "POST";
  /** With the query. */
  path: string;
  body?: string;
  /** For the log. */
  name: string;
  /** Missing if the call costs nothing. */
  paidModel?: string;
};

const LIST = /^\/v1(?:alpha|beta)?\/models$/;
const MODEL_CALL =
  /^\/v1(?:alpha|beta)?\/models\/([\w.-]+):(generateContent|streamGenerateContent|countTokens)$/;

/** Everything else is left out, above all the agent's dummy key. */
const QUERY = ["alt", "pageSize", "pageToken"];

const listOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [value];

function isOwnFunction(tool: unknown): boolean {
  return (
    isObject(tool) &&
    Object.keys(tool).every(
      (name) =>
        name === "functionDeclarations" || name === "function_declarations",
    )
  );
}

/** Whether the parts of a message name a file by its address, which Google would then fetch. */
function hasFileAddress(message: unknown): boolean {
  if (!isObject(message)) return false;
  return listOf(message["parts"])
    .filter(isObject)
    .some(
      (part) =>
        "fileData" in part ||
        "file_data" in part ||
        hasFileAddress(part["functionResponse"]) ||
        hasFileAddress(part["function_response"]),
    );
}

function checkBody(body: JsonObject): void {
  if (!listOf(body["tools"] ?? []).every(isOwnFunction))
    throw new Refusal(
      "The relay allows only the agent's own functions as tools, not web search or others that run at Google.",
    );
  const messages = [
    ...listOf(body["contents"]),
    body["systemInstruction"],
    body["system_instruction"],
  ];
  if (messages.some(hasFileAddress))
    throw new Refusal("The relay allows no files that Google would fetch.");
  const tier = body["serviceTier"] ?? body["service_tier"] ?? "standard";
  if (tier !== "standard")
    throw new Refusal("The relay allows only the standard service tier.");
}

function parseBody(text: string): JsonObject {
  try {
    const body: unknown = JSON.parse(text);
    if (isObject(body)) return body;
  } catch {
    // Not JSON.
  }
  throw new Refusal("The body is not a JSON object.", 400, "INVALID_ARGUMENT");
}

/** Without a path if the address is not valid. */
function readAddress(address: string): { path: string; query: string } {
  const base = "http://relay";
  if (!URL.canParse(address, base)) return { path: "", query: "" };
  const { pathname, searchParams } = new URL(address, base);
  const query = new URLSearchParams(
    [...searchParams].filter(([name]) => QUERY.includes(name)),
  );
  return {
    path: pathname,
    query: query.size > 0 ? `?${query.toString()}` : "",
  };
}

/** Throws a `Refusal` if the request is not a plain model call. */
export function readCall(method: string, address: string, text: string): Call {
  const { path, query } = readAddress(address);
  if (method === "GET" && LIST.test(path))
    return { method, path: path + query, name: "list of models" };

  const [, model, action] = MODEL_CALL.exec(path) ?? [];
  if (!model || !action || method !== "POST")
    throw new Refusal("The relay allows only model calls.");
  if (!priceOf(model))
    throw new Refusal("The relay has no price for this model.");
  const body = parseBody(text);
  checkBody(body);
  return {
    method,
    path: path + query,
    // Not the agent's text: readers of JSON disagree on names that occur twice, for example.
    body: JSON.stringify(body),
    name: `${action} with ${model}`,
    ...(action !== "countTokens" && { paidModel: model }),
  };
}
