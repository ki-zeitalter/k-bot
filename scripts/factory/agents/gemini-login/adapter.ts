// Adapter of Google's agent CLI, `agy`, with a Google login (ADR 0007); the contract is at `runAgent`
// in ../../agent-run.ts. It runs as the user `agy` in a container that ../../google-login.ts has given
// a login.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { LOGIN_MODEL, LOGIN_VARIABLES } from "../../login/agy.ts";
import { readAdapterFiles } from "../adapter-files.ts";
import {
  COMMON_SETTINGS,
  readLastResult,
  readOutcome,
  runAgy,
  writeSettings,
} from "../gemini/agy.ts";

/**
 * Whether the quota of the subscription is used up. Nobody has seen this end of a run yet: the text is
 * from a user's report, so the list of `agy usage` counts as well, which has lines such as
 * `Gemini Models<tab>Weekly Limit Remaining<tab>99%<tab><time>`.
 */
function isQuotaUsedUp(): boolean {
  if (/quota reached/i.test(String(readLastResult(files)?.["error"])))
    return true;
  const { stdout } = spawnSync("agy", ["usage"], {
    env: { ...process.env, ...LOGIN_VARIABLES },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 60_000,
  });
  return /^Gemini Models\t.*\t0%/m.test(stdout);
}

const files = readAdapterFiles();
writeSettings(COMMON_SETTINGS);
const outcome = readOutcome(
  files,
  await runAgy(files, LOGIN_MODEL, LOGIN_VARIABLES),
);
writeFileSync(
  files.outcome,
  outcome === "error" && isQuotaUsedUp() ? "limit reached" : outcome,
);
