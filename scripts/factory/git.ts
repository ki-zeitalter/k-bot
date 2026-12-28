import { spawn, spawnSync } from "node:child_process";
import { forLog } from "./log.ts";

export type Git = ReturnType<typeof createGit>;

const WITHOUT_HOOKS = ["-c", "core.hooksPath=/dev/null"];

/**
 * Returns a function that runs git in a folder and returns its output as trimmed text. It uses no
 * global or system configuration and runs no hooks. A repo's own configuration still applies. So in
 * a repo an agent had access to, never use it outside the container, or where the result must be
 * trusted: `agent-check.ts` may, when the agent checks itself.
 */
export function createGit(
  cwd: string,
  access?: { url: string; token: string },
  options: {
    /** For a repo in a container: on a Mac, it does not belong to the user in there. */
    ofAnyOwner?: boolean;
  } = {},
) {
  const settings = options.ofAnyOwner
    ? [...WITHOUT_HOOKS, "-c", "safe.directory=*"]
    : WITHOUT_HOOKS;
  const env: NodeJS.ProcessEnv = {};
  // Variables such as GIT_DIR, set when a hook starts the tests, would redirect git.
  for (const [name, value] of Object.entries(process.env))
    if (!name.startsWith("GIT_")) env[name] = value;
  env["GIT_CONFIG_NOSYSTEM"] = "1";
  env["GIT_CONFIG_GLOBAL"] = "/dev/null";
  env["GIT_TERMINAL_PROMPT"] = "0";

  if (access) {
    // In the environment, because other processes can read arguments and git prints them in errors.
    const credentials = Buffer.from(`x-access-token:${access.token}`);
    env["GIT_CONFIG_COUNT"] = "1";
    env["GIT_CONFIG_KEY_0"] = `http.${access.url}/.extraHeader`;
    env["GIT_CONFIG_VALUE_0"] =
      `Authorization: Basic ${credentials.toString("base64")}`;
  }

  /** Runs git with the given input and returns its output, both unchanged. */
  function raw(args: string[], input: Buffer | string = ""): Buffer {
    const { status, error, stdout, stderr } = spawnSync(
      "git",
      [...settings, ...args],
      { cwd, env, input, maxBuffer: 1024 ** 3 },
    );
    // Git's messages can quote names that an agent chose.
    if (stderr?.length > 0) console.error(forLog(stderr.toString()));
    if (error || status !== 0)
      throw new Error(`git ${args.join(" ")} failed.`, { cause: error });
    return stdout;
  }

  /** Runs git and passes on its output in parts, for output of any size. */
  function stream(
    args: string[],
    input: string,
    onOutput: (part: Buffer) => void,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn("git", [...settings, ...args], {
        cwd,
        env,
        stdio: ["pipe", "pipe", "ignore"],
      });
      child.on("error", reject);
      // If git ends early, its exit code tells.
      child.stdin.on("error", () => {});
      child.stdout.on("data", onOutput);
      child.on("close", (status) => {
        if (status === 0) resolve();
        else reject(new Error(`git ${args.join(" ")} failed.`));
      });
      child.stdin.end(input);
    });
  }

  const run = (...args: string[]): string => raw(args).toString().trim();
  return Object.assign(run, { raw, stream });
}
