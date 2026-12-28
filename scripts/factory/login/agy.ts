/** What `agy` 1.6.4 needs in its environment to work with a login in a container. */
export const LOGIN_VARIABLES = {
  // The container has no keychain.
  AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true",
  AGY_CLI_DISABLE_AUTO_UPDATE: "true",
};

/**
 * Whether the quota for Gemini is used up, from the output of `agy usage`: lines such as
 * `Gemini Models   Weekly Limit Remaining   99%   <time>`, with tabs or spaces between the columns.
 */
export const isQuotaUsedUp = (usage: string): boolean =>
  /^Gemini Models\s.*\s0%/m.test(usage);

/** The model of runs with a login, as `agy models` lists it. */
export const LOGIN_MODEL = "gemini-helium-high";
