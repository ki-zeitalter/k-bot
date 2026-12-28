/** What `agy` 1.6.4 needs in its environment to work with a login in a container. */
export const LOGIN_VARIABLES = {
  // The container has no keychain.
  AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true",
  AGY_CLI_DISABLE_AUTO_UPDATE: "true",
};

/** The model of runs with a login, as `agy models` lists it. */
export const LOGIN_MODEL = "gemini-helium-high";
