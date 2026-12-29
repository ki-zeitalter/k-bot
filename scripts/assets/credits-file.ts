// The readable list of who and what made the assets, built from all `asset.json` files.
import { existsSync, readFileSync } from "node:fs";
import type { AssetData } from "./asset-data.ts";
import { ASSETS, type AssetFolder } from "./asset-folders.ts";

export const CREDITS_FILE = "CREDITS.md";
export const CREDITS_COMMAND = "npm run assets:credits";

const INTRODUCTION = `# Credits

k-bot is an unofficial fan project. Some of its art is AI-generated.

This file is built from the \`asset.json\` files in \`assets/\`. After a change there, run \`${CREDITS_COMMAND}\`.
`;

/** A text on one line that Markdown shows as it is. */
function escapeText(text: string): string {
  return text
    .trim()
    .replaceAll(/\s+/g, " ")
    .replaceAll(/[\\`*_[\]<>&]/g, String.raw`\$&`);
}

function describeOrigin({ origin, steps = [] }: AssetData): string {
  if (origin !== "generated") return origin;
  const generators = new Set(steps.map(({ generator }) => generator));
  return `AI-generated with ${[...generators].join(", ")}`;
}

function describeAsset(name: string, data: AssetData): string {
  const lines: [string, string | undefined][] = [
    ["Kind", data.kind],
    ["Origin", describeOrigin(data)],
    // Who made a third-party asset is in its credit line.
    [data.origin === "third-party" ? "Added by" : "Author", data.author],
    ["Licence", data.licence],
    ["Credit", data.creditLine],
    ["Changes", data.changes],
  ];
  const list = lines.flatMap(([label, text]) =>
    text === undefined ? [] : [`- ${label}: ${escapeText(text)}`],
  );
  // As a parsed URL, it has no characters that would end the link.
  if (data.source) list.push(`- Source: <${new URL(data.source).href}>`);
  list.push(`- Folder: \`${ASSETS}/${name}\``);
  return `## ${escapeText(data.title)}\n\n${list.join("\n")}\n`;
}

export function buildCredits(folders: AssetFolder[]): string {
  const assets = folders.flatMap(({ name, data }) =>
    data ? [describeAsset(name, data)] : [],
  );
  return [
    INTRODUCTION,
    ...(assets.length > 0 ? assets : ["There are no assets yet.\n"]),
  ].join("\n");
}

/** Without any assets, the file may be missing. */
export function isCreditsFileCurrent(folders: AssetFolder[]): boolean {
  if (!existsSync(CREDITS_FILE)) return folders.length === 0;
  // Git may have checked it out with Windows line ends.
  const current = readFileSync(CREDITS_FILE, "utf8").replaceAll("\r\n", "\n");
  return current === buildCredits(folders);
}
