// The two values that must not become public: the model key and the spend limit.
import { requireEnv } from "./actions.ts";

/** Fails if one is missing: without them, nothing could tell whether a text contains them. */
export function requireSecrets(): void {
  requireEnv("FACTORY_MODEL_KEY");
  requireEnv("FACTORY_SPEND_LIMIT_USD");
}

/** Without the line end that a pasted key may have, which its copies would lack. */
function modelKey(): string {
  const key = requireEnv("FACTORY_MODEL_KEY").trim();
  if (!key) throw new Error("FACTORY_MODEL_KEY is blank.");
  return key;
}

/** Searches data of any length, given in parts, for plain copies of the model key. */
export function searchModelKey() {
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
  const key = process.env["FACTORY_MODEL_KEY"]?.trim();
  return key ? text.replaceAll(key, "[model key removed]") : text;
}
