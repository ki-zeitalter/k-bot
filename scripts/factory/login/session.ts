// The part of ../google-login.ts in the container, run as the user `agy`. It never prints the login.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  isQuotaUsedUp,
  LOGIN_MODEL,
  LOGIN_VARIABLES,
  STORED_TOKENS,
} from "./agy.ts";

const FOLDER = join(homedir(), ".gemini", "antigravity-cli");
/**
 * By its path: by its name, it would not run as `agy`; see by-name.sh in the image. Only tests change
 * it, with the variable.
 */
const CURL = process.env["LOGIN_CURL"] ?? "/usr/bin/curl";
const RETRY_MS = process.env["LOGIN_CURL"] ? 10 : 2000;
const env = { ...process.env, ...LOGIN_VARIABLES };

function signIn(): void {
  // It would be replaced here, but stay valid at Google, and nobody could revoke it any more.
  if (readTokens().length > 0)
    throw new Error(
      "There already is a login. End it first: node scripts/factory/google-login.ts revoke",
    );
  const login = spawnSync("agy", ["login", "--no-browser"], {
    env,
    stdio: "inherit",
  });
  if (login.status !== 0) throw new Error("agy did not sign in.");
  checkLogin();
}

/** Asks `agy` something that uses no quota. */
function ask(...args: string[]): string {
  const { stdout } = spawnSync("agy", args, {
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 60_000,
  });
  return stdout ?? "";
}

/** Fails unless a run with this login can work and cannot cost money. */
function checkLogin(): void {
  if (!ask("models").includes(LOGIN_MODEL))
    throw new Error(
      `There is no login that gives access to ${LOGIN_MODEL}. Sign in with google-login.ts.`,
    );

  // Once the quota is used up, `agy` could go on with credits. It does not say whether it would, so
  // the only safe balance is none.
  const credits = /^Remaining credits\s+(\S+)\s*$/m.exec(
    ask("-p", "/credits"),
  )?.[1];
  if (credits !== "0")
    throw new Error(
      credits === undefined
        ? "agy does not say how many AI credits there are, so a run could cost money."
        : "The account has AI credits, which a run could spend. Runs are only possible without any.",
    );

  const usage = ask("usage");
  console.log(usage.trim());
  if (isQuotaUsedUp(usage))
    throw new Error("The quota is used up. The list above says until when.");
}

/** All tokens that `agy` has stored, the ones that last longest first. */
function readTokens(): string[] {
  const files = existsSync(FOLDER)
    ? readdirSync(FOLDER).filter((name) =>
        name.startsWith("antigravity-oauth-token"),
      )
    : [];
  const text = files
    .map((name) => readFileSync(join(FOLDER, name), "utf8"))
    .join("\n");
  const tokens = STORED_TOKENS.flatMap((pattern) => text.match(pattern) ?? []);
  return [...new Set(tokens)];
}

/** Asks Google to end the login that the token belongs to. Returns whether it had ended before. */
function revokeToken(token: string): boolean {
  const { stdout } = spawnSync(
    CURL,
    [
      "--silent",
      "--show-error",
      "--max-time",
      "30",
      "--write-out",
      "\n%{http_code}",
      // From the input, because everyone can read arguments.
      "--data-urlencode",
      "token@-",
      "https://oauth2.googleapis.com/revoke",
    ],
    { env, input: token, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] },
  );
  const status = /\d*$/.exec(stdout)?.[0];
  const hasEnded = status === "400" && stdout.includes('"invalid_token"');
  console.log(
    `Google answered ${status}${hasEnded ? ": the token is not valid any more" : ""}.`,
  );
  return hasEnded;
}

/** Google may need a moment until it no longer knows a token. */
const REVOKE_ATTEMPTS = 5;

/**
 * Revokes every token until Google says of each that it is not valid any more. The first answer ends
 * the login, usually with all its tokens; the next round confirms it.
 */
async function revoke(): Promise<void> {
  if (!existsSync(FOLDER) || readdirSync(FOLDER).length === 0) {
    console.log("There is no login.");
    return;
  }
  const tokens = readTokens();
  if (tokens.length === 0)
    throw new Error("The files of agy contain no token that could be revoked.");
  for (let attempt = 1; attempt <= REVOKE_ATTEMPTS; attempt++) {
    if (attempt > 1) await sleep(RETRY_MS);
    // All of them, because they can belong to different logins.
    if (tokens.map(revokeToken).every(Boolean)) {
      console.log("Google confirms that the login has ended.");
      return;
    }
  }
  throw new Error("Google did not confirm that the login has ended.");
}

try {
  const action = process.argv[2];
  if (action === "sign-in") signIn();
  else if (action === "check") checkLogin();
  else await revoke();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
