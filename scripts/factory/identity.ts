/** The author of all commits that the factory pushes. GitHub links the address to no account. */
export const AUTHOR = {
  name: "k-bot factory",
  email: "factory@k-bot.invalid",
} as const;

/** The factory's GitHub App as the GraphQL API names it, without "[bot]". */
export const APP_LOGIN = "k-bot-factory";
