// Who is trusted (ADR 0005): the accounts in `trusted-authors.json` on `main`.
import { readLabelEvent, requireEnv } from "./actions.ts";
import { createGit } from "./git.ts";
import { APP_LOGIN } from "./identity.ts";

/** An account as the GraphQL API describes it; `null` if it was deleted or is not known. */
export type Actor = { type: string; login: string } | null;

export type TrustedAuthors = { includes: (actor: Actor) => boolean };

/** A user can have the same name as the App, so the type counts, too. */
export const isFactoryApp = (actor: Actor): boolean =>
  actor?.type === "Bot" && actor.login === APP_LOGIN;

/** Reads the list from `main`, whatever the checkout in GITHUB_WORKSPACE has checked out. */
export function readTrustedAuthors(): TrustedAuthors {
  const list: unknown = JSON.parse(
    createGit(requireEnv("GITHUB_WORKSPACE"))(
      "show",
      "refs/remotes/origin/main:scripts/factory/trusted-authors.json",
    ),
  );
  if (!Array.isArray(list))
    throw new Error("trusted-authors.json is not a list of account names.");
  const logins = new Set(list.map((login) => String(login).toLowerCase()));
  return {
    // The API names Apps without "[bot]", so an App could have the same name as a user.
    includes: (actor) =>
      actor?.type === "User" && logins.has(actor.login.toLowerCase()),
  };
}

/** Checks who applied the label and who pressed "Re-run". Returns why the run must not start. */
export function findUntrustedStarter(
  trusted: TrustedAuthors,
): string | undefined {
  const { sender } = readLabelEvent();
  if (!trusted.includes(sender))
    return `\`${sender.login}\` is not a trusted author, but applied the label.`;
  // The same account as the sender, unless somebody pressed "Re-run".
  const starter = requireEnv("GITHUB_TRIGGERING_ACTOR");
  if (!trusted.includes({ type: "User", login: starter }))
    return `\`${starter}\` is not a trusted author, but started this run again.`;
  return undefined;
}
