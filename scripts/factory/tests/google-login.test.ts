// Signing in and revoking the login, with stand-ins for docker, `agy` and Google.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, vi } from "vitest";
import { writeBashScript } from "./support/bash-script.ts";
import { createDocker } from "./support/docker.ts";

vi.setConfig({ testTimeout: 30_000 });

const PROGRAM = fileURLToPath(new URL("../google-login.ts", import.meta.url));
const REFRESH = "1//refresh-secret";
const ACCESS = "ya29.access-secret";

type Setup = {
  /** Whether there is a login already. */
  login?: boolean;
  /** The process that has the lock. */
  lock?: number;
  models?: string;
  credits?: string;
  quota?: string;
  /** The tokens that end each other: revoking one of them revokes all. The others stay valid. */
  revocable?: string[][];
};

async function run(action: string, setup: Setup = {}) {
  const docker = createDocker();
  const home = join(docker.dir, "home");
  const bin = join(docker.dir, "bin");
  const folder = join(home, ".gemini", "antigravity-cli");
  mkdirSync(folder, { recursive: true });
  mkdirSync(bin);
  if (setup.lock) {
    mkdirSync(join(home, ".k-bot-factory"));
    writeFileSync(join(home, ".k-bot-factory", "lock"), String(setup.lock));
  }
  const file = join(folder, "antigravity-oauth-token-unified");
  const login = JSON.stringify({ access: ACCESS, refresh: REFRESH });
  if (setup.login) writeFileSync(file, login);
  writeBashScript(
    join(bin, "agy"),
    `[[ "$AGY_CLI_FORCE_FILE_TOKEN_STORAGE" == true ]] || exit 1
if [[ "$1" == login ]]; then echo '${login}' > ${file}; elif [[ "$1" == models ]]; then echo "${setup.models ?? "gemini-helium-high"}"
elif [[ "$1" == usage ]]; then printf 'Gemini Models\\tWeekly Limit Remaining\\t${setup.quota ?? "100"}%%\\t2027-01-04\\n'
elif [[ "$2" == /credits ]]; then printf 'Model credits\\n${setup.credits ?? "Remaining credits  0"}\\nUpgrade  https://example.com\\n'
fi`,
  );
  const calls = join(docker.dir, "curl");
  // Like Google: the first answer for a token revokes its login, and the next one says so.
  const answers = (setup.revocable ?? []).map(
    (tokens, index) =>
      `${tokens.map((token) => `"${token}"`).join("|")}) grant=${docker.dir}/revoked-${index} ;;`,
  );
  writeBashScript(
    join(bin, "curl"),
    `echo "$*" >> ${calls}
case "$(cat)" in
${answers.join("\n")}
*) printf '{"error":"unavailable"}\\n503'; exit ;;
esac
if [[ -e "$grant" ]]; then printf '{"error":"invalid_token"}\\n400'; else : > "$grant"; printf '{}\\n200'; fi`,
  );
  const { status, output } = await docker.start(
    process.execPath,
    [PROGRAM, action],
    {
      env: {
        HOME: home,
        LOGIN_CURL: join(bin, "curl"),
        PATH: `${bin}:${fileURLToPath(new URL("support/docker-bin", import.meta.url))}:${process.env["PATH"]}`,
      },
    },
  ).ended;
  return {
    status,
    output,
    container: docker.calls().find(([command]) => command === "run") ?? [],
    deleted: docker.calls().some(([command]) => command === "volume"),
    curl: existsSync(calls) ? readFileSync(calls, "utf8") : "",
  };
}

test("signing in stores a login in the volume, on the terminal of the user", async () => {
  const { status, output, container } = await run("sign-in");

  expect(output).toContain("The login works and is stored.");
  expect(status).toBe(0);
  expect(container).toContain("--tty");
  expect(container).toContain(
    "type=volume,source=k-bot-factory-login,target=/home/agy/.gemini",
  );
});

test("a login without the model of the subscription is reported", async () => {
  const { status, output } = await run("sign-in", { models: "other" });

  expect(status).toBe(1);
  expect(output).toContain("no login that gives access to gemini-helium-high");
});

test.each<[string, Setup, string]>([
  ["no login", { models: "error: not signed in" }, "Sign in with"],
  ["AI credits", { credits: "Remaining credits  1,000" }, "has AI credits"],
  ["ten credits", { credits: "Remaining credits  10" }, "has AI credits"],
  ["an unknown answer", { credits: "Credits: none" }, "does not say"],
  ["no quota", { quota: "0" }, "The quota is used up."],
])("the login cannot be used with %s", async (_, setup, reason) => {
  const { status, output } = await run("check", setup);

  expect(status).toBe(1);
  expect(output).toContain(reason);
});

test("a login with quota and without AI credits can be used", async () => {
  const { status, output } = await run("check");

  expect(status).toBe(0);
  expect(output).toContain("Weekly Limit Remaining");
});

test("a revoked login is deleted, and never in arguments or in the output", async () => {
  const { status, output, deleted, curl } = await run("revoke", {
    login: true,
    revocable: [[REFRESH, ACCESS]],
  });

  expect(output).toContain("Google confirms that the login has ended.");
  expect(status).toBe(0);
  expect(deleted).toBe(true);
  expect(curl).not.toBe("");
  expect(output + curl).not.toContain("secret");
});

test("tokens of different logins are all revoked", async () => {
  const { status, deleted } = await run("revoke", {
    login: true,
    revocable: [[REFRESH], [ACCESS]],
  });

  expect(status).toBe(0);
  expect(deleted).toBe(true);
});

test("a login stays if one of its tokens may still be valid", async () => {
  const { status, output, deleted } = await run("revoke", {
    login: true,
    revocable: [[REFRESH]],
  });

  expect(status).toBe(1);
  expect(output).toContain("did not confirm that the login has ended");
  expect(deleted).toBe(false);
});

test("signing in does not replace a login that is still valid", async () => {
  const { status, output } = await run("sign-in", { login: true });

  expect(status).toBe(1);
  expect(output).toContain("There already is a login.");
});

test("the login is left alone while a run works with it", async () => {
  // This test itself is a program that is running.
  const { status, output, container } = await run("check", {
    lock: process.pid,
  });

  expect(status).toBe(1);
  expect(output).toContain("Another run is still going on");
  expect(container).toEqual([]);
});

test("a login that Google did not revoke stays, so that it can be tried again", async () => {
  const { status, output, deleted } = await run("revoke", { login: true });

  expect(status).toBe(1);
  expect(output).toContain("The login was NOT revoked");
  expect(deleted).toBe(false);
});

test("without a login there is nothing to revoke", async () => {
  const { status, output } = await run("revoke");

  expect(status).toBe(0);
  expect(output).toContain("There is no login.");
});
