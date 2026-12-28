// Where a run takes place, for the texts on GitHub.
import { actionsRunUrl } from "./actions.ts";

/** An Actions run, or a run on the code owner's Mac (ADR 0007), which has no page to link. */
export type RunSource = { url: string } | "mac";

export function runSource(): RunSource {
  return process.env["FACTORY_ON_MAC"] === "true"
    ? "mac"
    : { url: actionsRunUrl() };
}
