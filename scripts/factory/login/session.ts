// The part of ../google-login.ts in the container, run as the user `agy`. It never prints the login.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isQuotaUsedUp, LOGIN_MODEL, LOGIN_VARIABLES } from "./agy.ts";

const FOLDER = join(homedir(), ".gemini", "antigravity-cli");
/**
 * By its path: by its name, it would not run as `agy`; see by-name.sh in the image. Only tests change
 * it, with the variable.
 */
const CURL = process.env["LOGIN_CURL"] ?? "/usr/bin/curl";
const env = { ...process.env, ...LOGIN_VARIABLES };

function signIn(): void {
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

/** The refresh tokens first: they last until they are revoked, the others for an hour. */
function readTokens(): string[] {
  const files = existsSync(FOLDER)
    ? readdirSync(FOLDER).filter((name) =>
        name.startsWith("antigravity-oauth-token"),
      )
    : [];
  const text = files
    .map((name) => readFileSync(join(FOLDER, name), "utf8"))
    .join("\n");
  const find = (pattern: RegExp) => text.match(pattern) ?? [];
  return [...new Set([...find(/1\/\/[\w.-]+/g), ...find(/ya29\.[\w.-]+/g)])];
}

/** Whether Google has ended the login that the token belongs to. */
function revokeToken(token: string): boolean {
  const { stdout } = spawnSync(
    CURL,
    [
      "--silent",
      "--show-error",
      "--max-time",
      "30",
      "--output",
      "/dev/null",
      "--write-out",
      "%{http_code}",
      // From the input, because everyone can read arguments.
      "--data-urlencode",
      "token@-",
      "https://oauth2.googleapis.com/revoke",
    ],
    { env, input: token, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] },
  );
  console.log(`Google answered ${stdout}.`);
  return stdout === "200";
}

function revoke(): void {
  if (!existsSync(FOLDER) || readdirSync(FOLDER).length === 0) {
    console.log("There is no login.");
    return;
  }
  const tokens = readTokens();
  // One is enough: it ends the login with all its tokens.
  if (!tokens.some(revokeToken))
    throw new Error("Google did not revoke the login.");
  console.log("Google has revoked the login.");
}

try {
  const action = process.argv[2];
  if (action === "sign-in") signIn();
  else if (action === "check") checkLogin();
  else revoke();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
