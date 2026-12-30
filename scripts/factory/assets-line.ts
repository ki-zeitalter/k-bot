// The line in a ticket that lets its run generate assets, and so spend money on them (ADR 0008):
//
//     Assets: supply-crate, door-sound
import { selectedAgent } from "./agents.ts";

const NAME = "[a-z\\d]+(?:-[a-z\\d]+)*";
const LINE = new RegExp(
  `^Assets:[ \\t]*(${NAME}(?:[ \\t]*,[ \\t]*${NAME})*)[ \\t]*$`,
  "gm",
);

/** Looks as if it was meant to be such a line, for example with other names or as a list item. */
const SIMILAR = /^[\s>*_`#-]*assets[*_`]*:.*$/gim;

/** The assets that the approved text of a ticket names, or none. */
export const namedAssets = (ticket: string): string[] =>
  [...ticket.matchAll(LINE)].flatMap(([, names = ""]) =>
    names.split(",").map((name) => name.trim()),
  );

/**
 * Why this run cannot make the assets of the ticket; one full sentence each. A line that is almost right
 * counts, too: without a refusal, the agent would start and then have to give up.
 */
export function findAssetRefusals(ticket: string): string[] {
  const similar = ticket.replaceAll(LINE, "").match(SIMILAR);
  if (similar)
    return [
      "A line that starts with `Assets:` has to name the assets in lower case, separated by commas and without anything else, such as `Assets: supply-crate, door-sound`.",
    ];
  if (namedAssets(ticket).length === 0) return [];
  const { name, cannotMakeAssets } = selectedAgent();
  return cannotMakeAssets
    ? [
        `The ticket has a line \`Assets:\`, but a run with the agent \`${name}\` cannot make assets: ${cannotMakeAssets}.`,
      ]
    : [];
}
