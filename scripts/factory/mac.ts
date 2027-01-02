// What the programs for runs on the code owner's Mac share (ADR 0007).
import { fileURLToPath } from "node:url";
import { createAppToken } from "./github-app.ts";
import { connectToGitHub, type GitHub } from "./github.ts";
import { MAC_IMPLEMENT_LABEL, SCAN_LABEL } from "./actions.ts";
import { ENGINE } from "./image.ts";
import type { RunKind } from "./run-files.ts";
import { AGENT_LIMIT_MINUTES } from "./time-limits.ts";

/** The repo on GitHub. Only tests use another one. */
export const REMOTE =
  process.env["FACTORY_TEST_REMOTE"] ??
  "https://github.com/ki-zeitalter/k-bot.git";

/** The checkout that this program is in. */
export const LOCAL_REPO =
  process.env["FACTORY_TEST_REPO"] ??
  fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

/** Tests replace the container, and then there is no image. */
export const usesImage = process.env["FACTORY_SANDBOX"] === undefined;

/** The labels that start a run on this Mac, and what that run does. */
export const MAC_LABELS: ReadonlyMap<string, RunKind> = new Map([
  [MAC_IMPLEMENT_LABEL, "implement"],
  [SCAN_LABEL, "scan"],
]);

/** Sets what the scripts of the stages get from GitHub Actions and the workflow otherwise. */
export function setVariables(): void {
  const api = process.env["FACTORY_TEST_API"] ?? "https://api.github.com";
  Object.assign(process.env, {
    GITHUB_REPOSITORY: "ki-zeitalter/k-bot",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_API_URL: api,
    GITHUB_GRAPHQL_URL: `${api}/graphql`,
    FACTORY_ON_MAC: "true",
    FACTORY_AGENT: "gemini-login",
    FACTORY_AGENT_TIME_LIMIT_MINUTES:
      process.env["FACTORY_TEST_AGENT_MINUTES"] ?? String(AGENT_LIMIT_MINUTES),
    FACTORY_ENGINE: ENGINE,
  });
  // A token of the code owner must not be used by accident.
  delete process.env["GITHUB_TOKEN"];
}

/** Connects with a token of the App that lasts an hour and can do only what is listed. */
export async function connectAsApp(
  permissions: Record<string, "read" | "write">,
): Promise<GitHub> {
  process.env["GITHUB_TOKEN"] = await createAppToken(permissions);
  const github = connectToGitHub();
  delete process.env["GITHUB_TOKEN"];
  return github;
}
