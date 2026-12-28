// The code owner's Mac, for runs that do not take place on GitHub.
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import { writeBashScript } from "./bash-script.ts";
import type { Factory } from "./factory.ts";

const APP = fileURLToPath(new URL("../../github-app.ts", import.meta.url));
const SANDBOX = fileURLToPath(new URL("sandbox.ts", import.meta.url));

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

/** Starts a script of the factory. */
export function start(
  script: string,
  args: string[],
  env: Record<string, string>,
) {
  const child = spawn(process.execPath, [script, ...args], { env });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));
  const ended = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (status) => resolve(status ?? 1));
  });
  return { child, ended, output: () => output };
}

/** The environment of the Mac, with the App's key in its keychain. */
export async function createMac(factory: Factory) {
  const bin = join(factory.root, "mac-bin");
  const keychain = join(factory.root, "keychain");
  mkdirSync(bin);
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
    `if [[ "$1" == -i ]]; then read -r line; echo "\${line##* }" > ${keychain}
else cat ${keychain}; fi`,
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
