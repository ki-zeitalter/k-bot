// The Google login for runs on the code owner's Mac (ADR 0007). It is kept in a volume that only the
// containers for `agy` get, where only `agy` can read it.
//
//   node scripts/factory/google-login.ts sign-in   asks for a login and checks it
//   node scripts/factory/google-login.ts check     checks it: access, AI credits and quota
//   node scripts/factory/google-login.ts revoke    ends the login at Google and deletes it here
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE, LOGIN_VOLUME, SCRIPTS_DIR } from "./image.ts";
import { LOGIN_HOSTS } from "./login/hosts.ts";
import { LEAK_MARKER, takeLock } from "./mac-lock.ts";
import { sandboxArguments } from "./sandbox.ts";

/** Runs login/session.ts as `agy` in a new container, on this terminal. Returns its exit code. */
function inContainer(action: string, interactive: boolean): number {
  // The container needs a folder, but nothing goes in there.
  const folder = mkdtempSync(join(realpathSync(tmpdir()), "google-login-"));
  try {
    const { status, error } = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("container.ts", import.meta.url)),
        ...(interactive ? ["--interactive"] : []),
        ...sandboxArguments({
          mount: folder,
          cwd: folder,
          login: { hosts: LOGIN_HOSTS, volume: LOGIN_VOLUME },
          command: ["node", `${SCRIPTS_DIR}/factory/login/session.ts`, action],
        }),
      ],
      { stdio: "inherit" },
    );
    if (error) throw error;
    return status ?? 1;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function signIn(): number {
  console.log("Sign in with the account that has Google AI Pro.");
  const status = inContainer("sign-in", true);
  if (status === 0) console.log("The login works and is stored.");
  else
    console.error(
      "The login cannot be used for runs. The reason is above. If there is a login, it is stored; `revoke` ends it.",
    );
  return status;
}

function revoke(): number {
  if (inContainer("revoke", false) !== 0) {
    // Without it, nobody could revoke the login any more.
    console.error(
      `The login was NOT revoked, so it is still stored. Try again. If you are sure that it has ended, delete it with: ${ENGINE} volume rm ${LOGIN_VOLUME}`,
    );
    return 1;
  }
  const { status } = spawnSync(ENGINE, ["volume", "rm", LOGIN_VOLUME], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (status === 0) {
    rmSync(LEAK_MARKER, { force: true });
    console.log("Nothing of the login is left on this Mac.");
  } else console.error(`The volume ${LOGIN_VOLUME} could not be deleted.`);
  return status ?? 1;
}

const ACTIONS: Record<string, () => number> = {
  "sign-in": signIn,
  check: () => inContainer("check", false),
  revoke,
};
const action = ACTIONS[process.argv[2] ?? ""];
if (!action || process.argv.length !== 3)
  throw new Error("Usage: google-login.ts sign-in|check|revoke");
// Two containers must not use the volume at once: each one cleans it when it starts. A run that
// checks the login has the lock already.
if (process.env["FACTORY_ON_MAC"] !== "true") takeLock();
process.exitCode = action();
