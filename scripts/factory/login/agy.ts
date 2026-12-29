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
export const LOGIN_MODEL = "gemini-4-neon-high";

/**
 * The folders in a repo from which `agy` starts programs by itself, such as hooks and tool servers, as
 * its own user.
 */
export const PROGRAM_FOLDERS = [".agents", ".agent"];

/**
 * The tokens of a login in the files of `agy`, where nothing else looks like them. The refresh tokens
 * come first: they last until they are revoked, the others for an hour.
 */
export const STORED_TOKENS = [/1\/\/[\w.-]+/g, /ya29\.[\w.-]+/g];

/**
 * The same tokens in any other text. It is stricter, because a checksum or other data in Base64 can
 * contain `1//0` by chance: those have the start of a checksum or a long word directly before it. The
 * slashes can be escaped, as in JSON or in a URL.
 */
export const TOKEN_IN_TEXT =
  /ya29\.[\w-]{20,}[\w.-]*|(?=1[\\/%])(?<![A-Za-z0-9+/]{40})(?<!sha\d{1,3}-[A-Za-z0-9+/]{0,40})1(?:\\?\/|%2[Ff]){2}0[\w-]{20,}[\w.-]*/g;
