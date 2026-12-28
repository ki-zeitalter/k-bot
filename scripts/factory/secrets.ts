// What must not become public: the model key and the spend limit. An agent with a Google login has
// neither; instead, the login itself must not get out. In this file, it counts as a model key.
import { requireEnv } from "./actions.ts";
import { AGENTS, usesLogin } from "./agents.ts";

/**
 * The tokens of a Google login, known by their form: only the container of `agy` can read them, and
 * they change during a run. Random data such as checksums has longer words around such text.
 */
const LOGIN_TOKEN =
  /(?<![\w+/=-])(?:ya29\.[\w-]{20,}|1\/\/0[\w-]{20,})[\w.-]*/g;

/** More than enough of a token to know it, in two bytes per character. */
const LOGIN_OVERLAP = 128;

function runHasLogin(): boolean {
  const agent = AGENTS.get(process.env["FACTORY_AGENT"] ?? "");
  return agent !== undefined && usesLogin(agent);
}

/** Fails if one is missing: without them, nothing could tell whether a text contains them. */
export function requireSecrets(): void {
  if (runHasLogin()) return;
  requireEnv("FACTORY_MODEL_KEY");
  requireEnv("FACTORY_SPEND_LIMIT_USD");
}

/** Without the line end that a pasted key may have, which its copies would lack. */
function modelKey(): string {
  const key = requireEnv("FACTORY_MODEL_KEY").trim();
  if (!key) throw new Error("FACTORY_MODEL_KEY is blank.");
  return key;
}

/** Searches data of any length, given in parts, for the tokens of a login. */
function searchLogin() {
  let tail = Buffer.alloc(0);
  let found = false;
  return {
    add(part: Buffer): void {
      const data = Buffer.concat([tail, part]);
      // Without the zeros, text in UTF-16 looks the same.
      const text = data.toString("latin1").replaceAll("\0", "");
      found ||= text.search(LOGIN_TOKEN) >= 0;
      tail = data.subarray(Math.max(0, data.length - LOGIN_OVERLAP));
    },
    found: () => found,
  };
}

/** Searches data of any length, given in parts, for plain copies of the model key. */
export function searchModelKey() {
  if (runHasLogin()) return searchLogin();
  const utf16 = Buffer.from(modelKey(), "utf16le");
  const copies = [
    Buffer.from(modelKey()),
    utf16,
    // The other byte order.
    Buffer.from(utf16).swap16(),
  ];
  const overlap = utf16.length - 1;
  let tail = Buffer.alloc(0);
  let found = false;
  return {
    add(part: Buffer): void {
      const data = Buffer.concat([tail, part]);
      found ||= copies.some((copy) => data.includes(copy));
      // The key may continue in the next part.
      tail = data.subarray(Math.max(0, data.length - overlap));
    },
    found: () => found,
  };
}

export function containsModelKey(data: string | Buffer): boolean {
  const search = searchModelKey();
  search.add(Buffer.from(data));
  return search.found();
}

function escapeForRegExp(text: string): string {
  return text.replaceAll(/[^A-Za-z0-9]/g, String.raw`\$&`);
}

/** Replaces the spend limit, but not the same digits within another number or version. */
export function hideSpendLimit(text: string): string {
  // Not set in stage 1, which has no agent-written text.
  const limit = process.env["FACTORY_SPEND_LIMIT_USD"]?.trim();
  if (!limit) return text;
  const amount = new RegExp(
    String.raw`(?<![0-9]|[0-9]\.)${escapeForRegExp(limit)}(?!\.?[0-9])`,
    "g",
  );
  return text.replaceAll(amount, "[amount removed]");
}

/**
 * For text that goes to the log, and for errors of Google that the relay passes on to the agent.
 * Text that is posted blocks the run instead.
 */
export function hideModelKey(text: string): string {
  if (runHasLogin()) return text.replaceAll(LOGIN_TOKEN, "[login removed]");
  const key = process.env["FACTORY_MODEL_KEY"]?.trim();
  return key ? text.replaceAll(key, "[model key removed]") : text;
}
