// The program on the code owner's Mac that waits for labelled tickets.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";
import type { Factory } from "./factory.ts";
import { createMac, start } from "./mac.ts";

export const WATCH = fileURLToPath(
  new URL("../../watch-tickets.ts", import.meta.url),
);

/** Starts the program as macOS does, from its own clone of `main`. */
export async function startWatching(
  factory: Factory,
  variables: Record<string, string> = {},
) {
  const home = join(factory.baseEnv.HOME, ".k-bot-factory");
  const clone = join(home, "main");
  execFileSync("git", ["clone", "--quiet", factory.remote, clone]);
  const env = await createMac(factory);
  const program = start(WATCH, ["run"], {
    ...env,
    FACTORY_TEST_REPO: clone,
    FACTORY_TEST_POLL_MS: "100",
    // Any free one, because tests run at the same time.
    FACTORY_TEST_DASHBOARD_PORT: "0",
    ...variables,
  });
  onTestFinished(program.stop);
  const notifications = () => {
    const file = join(factory.root, "notifications");
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  };
  return { ...program, home, notifications };
}
