// What must not become public: the credential of the agent, which is the model key or a Google login,
// the fal.ai key of a run that generates assets, and the limits. A run with a login has no spend limit.
import { mkdirSync, writeFileSync } from "node:fs";
import { requireEnv } from "./actions.ts";
import { AGENTS, usesLogin } from "./agents.ts";
import { TOKEN_IN_TEXT } from "./login/agy.ts";
import { LEAK_MARKER, MAC_HOME } from "./mac-lock.ts";
import type { Run } from "./run-files.ts";

export type Credential = "Google login" | "model key" | "fal.ai key";

/** What is kept of the data before, to find a token that arrives in two parts. */
const LOGIN_OVERLAP = 256;

/** The start of it, which only tells what is before a token. A token in there was found before. */
const LOGIN_CONTEXT = 64;

function runHasLogin(): boolean {
  const agent = AGENTS.get(process.env["FACTORY_AGENT"] ?? "");
  return agent !== undefined && usesLogin(agent);
}

/**
 * How the spend limit and the asset limit have to be written, so that they can be found in logs:
 * docs/software-factory/configuration.md says why.
 */
export const LIMIT_FORMAT = /^\d+\.\d[1-9]$/;

/** Fails if one is missing: without them, nothing could tell whether a text contains them. */
export function requireSecrets({ assets }: Run): void {
  if (assets.length > 0) {
    requireEnv("FACTORY_FAL_KEY");
    requireEnv("FACTORY_ASSET_LIMIT_USD");
  }
  if (runHasLogin()) return;
  requireEnv("FACTORY_MODEL_KEY");
  requireEnv("FACTORY_SPEND_LIMIT_USD");
}

/**
 * Whether the asset limit can be found in logs, if the run has one. The secret on GitHub is checked only
 * here, because the steps before do not get it.
 */
export const hasValidAssetLimit = ({ assets }: Run): boolean =>
  assets.length === 0 ||
  LIMIT_FORMAT.test(requireEnv("FACTORY_ASSET_LIMIT_USD"));

/** Without the line end that a pasted key may have, which its copies would lack. */
function modelKey(): string {
  const key = requireEnv("FACTORY_MODEL_KEY").trim();
  if (!key) throw new Error("FACTORY_MODEL_KEY is blank.");
  return key;
}

/** Only runs that generate assets have one. */
const falKey = () => process.env["FACTORY_FAL_KEY"]?.trim();

/**
 * Says what to do about credentials that were found where they must not be. After a login, it also
 * prevents further runs until then.
 */
export function warnAboutLeak(found: Credential[]): void {
  // Only runs on the code owner's Mac have a login, and only there is the key in the keychain.
  const replaceFalKey = runHasLogin()
    ? "store a new one: node scripts/factory/fal-key.ts store"
    : "create a new one and replace the secret FACTORY_FAL_KEY";
  if (found.includes("fal.ai key"))
    console.log(
      `WARNING: The agent may have read the fal.ai key. Delete it now at https://fal.ai/dashboard/keys, then ${replaceFalKey}`,
    );
  if (!found.includes("Google login")) return;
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

/** Searches data of any length, given in parts, for plain copies of a key. */
function searchKey(key: string) {
  const utf16 = Buffer.from(key, "utf16le");
  const copies = [
    Buffer.from(key),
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

/** Searches data of any length, given in parts, for all credentials of the run. */
export function searchCredentials() {
  const fal = falKey();
  const searches: { name: Credential; search: ReturnType<typeof searchKey> }[] =
    [
      runHasLogin()
        ? { name: "Google login", search: searchLogin() }
        : { name: "model key", search: searchKey(modelKey()) },
    ];
  if (fal) searches.push({ name: "fal.ai key", search: searchKey(fal) });
  return {
    add(part: Buffer): void {
      for (const { search } of searches) search.add(part);
    },
    found: (): Credential[] =>
      searches.filter(({ search }) => search.found()).map(({ name }) => name),
  };
}

export function findCredentials(data: string | Buffer): Credential[] {
  const search = searchCredentials();
  search.add(Buffer.from(data));
  return search.found();
}

function escapeForRegExp(text: string): string {
  return text.replaceAll(/[^A-Za-z0-9]/g, String.raw`\$&`);
}

/** Replaces an amount, but not the same digits within another number or version. */
function hideAmount(text: string, amount: string): string {
  const pattern = new RegExp(
    String.raw`(?<![0-9]|[0-9]\.)${escapeForRegExp(amount)}(?!\.?[0-9])`,
    "g",
  );
  return text.replaceAll(pattern, "[amount removed]");
}

/** Replaces the spend limit and the asset limit. */
export function hideLimits(text: string): string {
  // Not set in stage 1, which has no agent-written text, and not every run has both.
  const limits = ["FACTORY_SPEND_LIMIT_USD", "FACTORY_ASSET_LIMIT_USD"]
    .map((name) => process.env[name]?.trim() ?? "")
    .filter(Boolean);
  return limits.reduce(hideAmount, text);
}

/**
 * For text that goes to the log, and for errors of Google that the relay passes on to the agent.
 * Text that is posted blocks the run instead.
 */
export function hideCredentials(text: string): string {
  const fal = falKey();
  const rest = fal ? text.replaceAll(fal, "[fal.ai key removed]") : text;
  if (runHasLogin()) return rest.replaceAll(TOKEN_IN_TEXT, "[login removed]");
  const key = process.env["FACTORY_MODEL_KEY"]?.trim();
  return key ? rest.replaceAll(key, "[model key removed]") : rest;
}
