// The code owner's Mac, for runs that do not take place on GitHub.
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, vi } from "vitest";
import { writeBashScript } from "./bash-script.ts";
import type { Factory } from "./factory.ts";

const APP = fileURLToPath(new URL("../../github-app.ts", import.meta.url));
const SANDBOX = fileURLToPath(new URL("sandbox.ts", import.meta.url));

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

/** Sends a signal to a process group; 0 only asks. Returns whether there still was a program in it. */
function signalGroup(group: number, signal: "SIGTERM" | 0): boolean {
  try {
    process.kill(-group, signal);
    return true;
  } catch {
    return false;
  }
}

/** Starts a script of the factory. */
export function start(
  script: string,
  args: string[],
  env: Record<string, string>,
) {
  const child = spawn(process.execPath, [script, ...args], {
    env,
    // A process group of its own, as macOS gives a service.
    detached: true,
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));
  const ended = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (status) => resolve(status ?? 1));
  });
  /**
   * Ends it with all programs that it has started, and waits for that. Otherwise, for example a `git`
   * that outlives it could still write into a folder that the test deletes.
   */
  const stop = async () => {
    const { pid } = child;
    if (!pid || !signalGroup(pid, "SIGTERM")) return;
    await vi.waitUntil(() => !signalGroup(pid, 0), { timeout: 10_000 });
  };
  return { child, ended, stop, output: () => output };
}

/** The environment of the Mac, with the App's key in its keychain. */
export async function createMac(factory: Factory) {
  const bin = join(factory.root, "mac-bin");
  const keychain = join(factory.root, "keychain");
  mkdirSync(bin);
  mkdirSync(keychain);
  writeBashScript(join(bin, "caffeinate"), "exit 0");
  // Keeps what would be shown.
  writeBashScript(
    join(bin, "osascript"),
    `echo "\${@: -1}" >> ${join(factory.root, "notifications")}`,
  );
  writeBashScript(
    join(bin, "launchctl"),
    `echo "$*" >> ${join(factory.root, "launchctl")}`,
  );
  writeBashScript(
    join(bin, "security"),
    // One file for each item, named by the word after \`-s\`.
    `action=$1; [[ "$1" != -i ]] || read -ra line
words=("$@" "\${line[@]}")
for ((i = 0; i < \${#words[@]}; i++)); do
  [[ "\${words[i]}" != -s ]] || item=${keychain}/\${words[i + 1]}
done
case "$action" in
  -i) echo "\${words[-1]}" > "$item" ;;
  delete-generic-password) rm "$item" ;;
  # As on macOS, if there is no such item.
  *) [[ -e "$item" ]] || exit 44; cat "$item" ;;
esac`,
  );
  const env = {
    ...factory.baseEnv,
    PATH: `${bin}:${factory.baseEnv.PATH}`,
    FACTORY_TEST_API: factory.github.url,
    FACTORY_TEST_REMOTE: factory.remote,
    FACTORY_SANDBOX: SANDBOX,
  };
  const file = join(factory.root, "app.pem");
  const key = privateKey.export({ type: "pkcs1", format: "pem" });
  writeFileSync(file, key);
  const stored = start(APP, ["Iv23liExample", file], env);
  expect(await stored.ended).toBe(0);
  factory.github.appKey = publicKey;
  return env;
}
