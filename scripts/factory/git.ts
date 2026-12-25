import { execFileSync } from "node:child_process";

/**
 * Returns a function that runs git in a folder and returns its output. It uses no global or system
 * configuration and runs no hooks. A repo's own configuration still applies, so never use it in a
 * repo an agent had access to.
 */
export function createGit(
  cwd: string,
  access?: { url: string; token: string },
) {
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

  return (...args: string[]): string =>
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd,
      env,
      encoding: "utf8",
      maxBuffer: 1024 ** 3,
      stdio: ["ignore", "pipe", "inherit"],
    }).trim();
}
