// What the tests of runs with assets on the Mac and on GitHub share: the ticket's line, and what the
// stand-in for `agy` does in the test repo to make an asset.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

const assetScript = (name: string) =>
  fileURLToPath(new URL(`../../../assets/${name}`, import.meta.url));
const GENERATE = assetScript("generate.ts");

export const LINE = "Assets: supply-crate";
export const LIMIT = "43.21";
/** Enough for one image at the maximum price of the model list, but not for two. */
export const LIMIT_FOR_ONE = "0.13";

export const generateCrate = (prompt: string) =>
  `node ${GENERATE} supply-crate --model=fal-ai/nano-banana-2 --prompt="${prompt}"`;
/** What the agent does to make the asset. */
export const MAKE_CRATE = [
  generateCrate("A crate"),
  "git add assets && git commit --quiet --message 'Add the crate'",
];
/** Asks for a second asset, and goes on if that is refused. */
export const TRY_DOOR = `node ${GENERATE} door --model=fal-ai/nano-banana-2 --prompt="A door" || true`;

/** What the stand-in for `agy` does, described in `bin/agy`. */
export type AgyWork = { commands?: string[]; ending?: string; text?: string };

/** What a test repo needs for a run in which `agy` makes assets. */
export const filesForAssets = (work: AgyWork) => ({
  "fake-agy.json": JSON.stringify(work),
  ".gitignore": "node_modules\nassets-raw\n",
  "scripts/assets/generators.json": readFileSync(
    assetScript("generators.json"),
    "utf8",
  ),
});

/** Neither the limit nor any price is in what a run shows. */
export function expectNoAmounts(texts: string[], limit: string) {
  const amount = new RegExp(
    String.raw`(?<![\d.])${limit.replace(".", String.raw`\.`)}(?!\d)|\$\d+\.\d`,
  );
  for (const text of texts) expect(text).not.toMatch(amount);
}
