// What must not become public: the credential of the agent, which is the model key or a Google login,
// and the spend limit, which a run with a login does not have.
import { mkdirSync, writeFileSync } from "node:fs";
import { requireEnv } from "./actions.ts";
import { AGENTS, usesLogin } from "./agents.ts";
import { TOKEN_IN_TEXT } from "./login/agy.ts";
import { LEAK_MARKER, MAC_HOME } from "./mac-lock.ts";

/** What is kept of the data before, to find a token that arrives in two parts. */
const LOGIN_OVERLAP = 256;

/** The start of it, which only tells what is before a token. A token in there was found before. */
const LOGIN_CONTEXT = 64;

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

/** For messages on the terminal and in the log. */
export const credentialName = (): string =>
  runHasLogin() ? "Google login" : "model key";

/** Says what to do if the login was found where it must not be, and prevents further runs until then. */
export function warnAboutLogin(): void {
  if (!runHasLogin()) return;
  console.log(
    "WARNING: The agent may have read the Google login. End it now: node scripts/factory/google-login.ts revoke",
  );
  mkdirSync(MAC_HOME, { recursive: true });
  writeFileSync(LEAK_MARKER, "");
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
      const start = tail.length < LOGIN_OVERLAP ? 0 : LOGIN_CONTEXT;
      found ||= [...text.matchAll(TOKEN_IN_TEXT)].some(
        ({ index }) => index >= start,
      );
      tail = data.subarray(Math.max(0, data.length - LOGIN_OVERLAP));
    },
    found: () => found,
  };
}

/** Searches data of any length, given in parts, for plain copies of the credential. */
export function searchCredential() {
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

export function containsCredential(data: string | Buffer): boolean {
  const search = searchCredential();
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
export function hideCredential(text: string): string {
  if (runHasLogin()) return text.replaceAll(TOKEN_IN_TEXT, "[login removed]");
  const key = process.env["FACTORY_MODEL_KEY"]?.trim();
  return key ? text.replaceAll(key, "[model key removed]") : text;
}
