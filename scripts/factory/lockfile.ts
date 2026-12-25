// The npm lockfile as `npm ci` understands it: which package goes into which folder, and which
// package a folder's code gets when it asks for another one.
import { asObject, asText, isObject, type JsonObject } from "./json-files.ts";

export const FOLDER = "node_modules/";

/** Entries by folder, such as `node_modules/a/node_modules/b`. The project itself is `""`. */
export type LockedPackages = Map<string, JsonObject>;

export function readPackages(lockfile: JsonObject): LockedPackages {
  return new Map(
    Object.entries(asObject(lockfile["packages"])).map(([folder, entry]) => [
      folder,
      asObject(entry),
    ]),
  );
}

/** The name in the folder. An entry's own `name` field could claim anything. */
export function nameOf(folder: string): string {
  return folder.slice(folder.lastIndexOf(FOLDER) + FOLDER.length);
}

/** The commands that a package installs, in small letters: some file systems ignore case. */
export function commandsOf(entry: JsonObject): string[] {
  return Object.entries(asObject(entry["bin"] ?? {})).map(([name, file]) => {
    asText(file);
    return name.toLowerCase();
  });
}

/** Finds a package like Node does: in the folder that asks, then in each one around it. */
function findPackage(
  packages: LockedPackages,
  from: string,
  name: string,
): string | undefined {
  let around = from;
  while (around) {
    const folder = `${around}/${FOLDER}${name}`;
    if (packages.has(folder)) return folder;
    const end = around.lastIndexOf(`/${FOLDER}`);
    around = around.slice(0, Math.max(0, end));
  }
  return packages.has(FOLDER + name) ? FOLDER + name : undefined;
}

/** The names of the packages that an entry needs, without optional ones that npm does not install. */
function neededBy(entry: JsonObject): string[] {
  const optional = Object.entries(asObject(entry["peerDependenciesMeta"] ?? {}))
    .filter(([, meta]) => isObject(meta) && meta["optional"] === true)
    .map(([name]) => name);
  return [
    ...Object.keys(asObject(entry["dependencies"] ?? {})),
    ...Object.keys(asObject(entry["optionalDependencies"] ?? {})),
    ...Object.keys(asObject(entry["peerDependencies"] ?? {})).filter(
      (name) => !optional.includes(name),
    ),
  ];
}

/** The folders of some of the project's packages and of everything they need. */
export function foldersOf(
  packages: LockedPackages,
  names: string[],
): Set<string> {
  const folders = new Set<string>();
  const queue = names
    .map((name) => FOLDER + name)
    .filter((folder) => packages.has(folder));
  for (const folder of queue) {
    if (folders.has(folder)) continue;
    folders.add(folder);
    for (const name of neededBy(packages.get(folder) ?? {})) {
      const needed = findPackage(packages, folder, name);
      if (needed) queue.push(needed);
    }
  }
  return folders;
}
