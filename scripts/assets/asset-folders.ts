// The folder `assets/` of the project in the current directory, with one folder per asset.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseAssetData, type AssetData } from "./asset-data.ts";

export type AssetFile = { path: string; size: number };

export type AssetFolder = {
  name: string;
  /** All files except `asset.json`, with paths from the project's folder. */
  files: AssetFile[];
  /** Missing if `asset.json` has problems. */
  data?: AssetData;
  /** What is wrong with `asset.json`. */
  problems: string[];
};

export const ASSETS = "assets";
export const DATA_FILE = "asset.json";

/** Finder writes them into every folder it shows. */
const isIgnored = (name: string) => name === ".DS_Store";

function listFiles(folder: string): AssetFile[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory() && !isIgnored(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => path !== join(folder, DATA_FILE))
    .toSorted()
    .map((path) => ({ path, size: statSync(path).size }));
}

function readAssetFolder(name: string): AssetFolder {
  const folder = join(ASSETS, name);
  const dataFile = join(folder, DATA_FILE);
  const files = listFiles(folder);
  if (!existsSync(dataFile))
    return { name, files, problems: [`${DATA_FILE} is missing`] };
  return {
    name,
    files,
    problems: [],
    ...parseAssetData(readFileSync(dataFile, "utf8")),
  };
}

/** Sorted by name, the same on every machine. */
export function readAssetFolders(): AssetFolder[] {
  if (!existsSync(ASSETS)) return [];
  return readdirSync(ASSETS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted()
    .map(readAssetFolder);
}

/** Paths of what is in `assets/` beside the folders, except the files with these names. */
export function listStrayFiles(allowed: readonly string[]): string[] {
  if (!existsSync(ASSETS)) return [];
  return readdirSync(ASSETS, { withFileTypes: true })
    .filter((entry) => !entry.isDirectory() && !isIgnored(entry.name))
    .map((entry) => entry.name)
    .filter((name) => !allowed.includes(name))
    .map((name) => join(ASSETS, name));
}

/** One line per problem of an `asset.json`. */
export function listDataProblems(folders: AssetFolder[]): string[] {
  return folders.flatMap(({ name, problems }) =>
    problems.map((problem) => `${ASSETS}/${name}: ${problem}`),
  );
}
