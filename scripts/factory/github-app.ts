// The GitHub App's key and tokens for runs on the code owner's Mac (ADR 0007). The key is in the
// keychain and is read only here, outside the container.
//
//   node scripts/factory/github-app.ts <client ID> <file with the key, .pem>   stores the key
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { requireEnv } from "./actions.ts";
import { asObject, asText } from "./json-files.ts";
import { readFromKeychain, storeInKeychain } from "./keychain.ts";
import { forLog } from "./log.ts";

const KEYCHAIN_ITEM = "k-bot-factory-app";

type AppKey = { clientId: string; key: string };

function readKey(): AppKey {
  try {
    const { clientId, key } = readFromKeychain(KEYCHAIN_ITEM);
    return { clientId: asText(clientId), key: asText(key) };
  } catch (error) {
    throw new Error(
      "The key of the GitHub App could not be read from the keychain. docs/software-factory/setup.md says how to store it.",
      { cause: error },
    );
  }
}

function storeKey(clientId: string, file: string): void {
  const key = readFileSync(file, "utf8");
  // Fails if it is no private key.
  createPrivateKey(key);
  if (!/^[\w.-]+$/.test(clientId))
    throw new Error("This is no client ID of a GitHub App.");
  storeInKeychain(KEYCHAIN_ITEM, { clientId, key });
}

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** Proves for a few minutes that a request comes from the App. */
function createProof({ clientId, key }: AppKey): string {
  const now = Math.floor(Date.now() / 1000);
  const content = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    // Allows for a clock that is fast.
    iat: now - 60,
    exp: now + 5 * 60,
    iss: clientId,
  })}`;
  const signature = sign("RSA-SHA256", Buffer.from(content), key);
  return `${content}.${signature.toString("base64url")}`;
}

/** Creates a token for this repo only, which ends after an hour and can do only what is listed. */
export async function createAppToken(
  permissions: Record<string, "read" | "write">,
): Promise<string> {
  const proof = createProof(readKey());
  const repository = requireEnv("GITHUB_REPOSITORY");
  async function request(method: string, path: string, body?: object) {
    const response = await fetch(requireEnv("GITHUB_API_URL") + path, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${proof}`,
        "x-github-api-version": "2022-11-28",
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok)
      throw new Error(
        `GitHub answered ${response.status} to the App at ${path}:\n${forLog(text)}`,
      );
    return asObject(JSON.parse(text));
  }
  const { id } = await request("GET", `/repos/${repository}/installation`);
  const { token } = await request(
    "POST",
    `/app/installations/${Number(id)}/access_tokens`,
    { repositories: [repository.split("/")[1]], permissions },
  );
  return asText(token);
}

if (import.meta.main) {
  const [clientId, file, ...others] = process.argv.slice(2);
  if (!clientId || !file || others.length > 0)
    throw new Error("Usage: github-app.ts <client ID> <file with the key>");
  storeKey(clientId, file);
  console.log(`The key is in the keychain. Delete the file ${file} now.`);
}
