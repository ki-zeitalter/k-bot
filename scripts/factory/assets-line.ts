// The line in a ticket that lets its run generate assets, and so spend money on them (ADR 0008):
//
//     Assets: supply-crate, door-sound
import { selectedAgent } from "./agents.ts";

const NAME = "[a-z\\d]+(?:-[a-z\\d]+)*";
const LINE = new RegExp(
  `^Assets:[ \\t]*(${NAME}(?:[ \\t]*,[ \\t]*${NAME})*)[ \\t]*$`,
  "gm",
);

/** The assets that the approved text of a ticket names, or none. */
export const namedAssets = (ticket: string): string[] =>
  [...ticket.matchAll(LINE)].flatMap(([, names = ""]) =>
    names.split(",").map((name) => name.trim()),
  );

/** Why the agent of this run cannot make the assets of the ticket; one full sentence each. */
export function findAssetRefusals(ticket: string): string[] {
  if (namedAssets(ticket).length === 0) return [];
  const { name, cannotMakeAssets } = selectedAgent();
  return cannotMakeAssets
    ? [
        `The ticket has a line \`Assets:\`, but a run with the agent \`${name}\` cannot make assets: ${cannotMakeAssets}.`,
      ]
    : [];
}
