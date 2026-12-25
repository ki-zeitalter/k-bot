// Which npm packages differ between two commits. `package.json` and the lockfile were written by
// the agent: a file that is not what npm writes is reported as unreadable, never trusted.
import type { Git } from "./git.ts";
import {
  asObject,
  asText,
  readJsonObject,
  type JsonObject,
} from "./json-files.ts";
import { FOLDER, nameOf, readPackages } from "./lockfile.ts";
import { readTreeFile } from "./tree-changes.ts";

/** A direct package in one commit. */
type DirectPackage = {
  /** The version or range in `package.json`. */
  wanted: string;
  development: boolean;
  locked?: LockedPackage | undefined;
};

type LockedPackage = {
  version: string;
  /** Differs whenever npm would install something else. */
  identity: string;
};

export type PackageChange = {
  name: string;
  /** Missing for a new package. */
  from?: DirectPackage;
  to: DirectPackage;
};

export type PackageChanges = {
  /** New and updated packages from `package.json`. */
  direct: PackageChange[];
  /** Numbers of other packages in the lockfile that are new, or no longer the same. */
  indirect: { added: number; updated: number };
  /** Files that could not be read, so that the other fields may be incomplete. */
  unreadable: string[];
};

/** Reads a JSON file from the top folder of a commit; a missing file counts as empty. */
function readJson(git: Git, commit: string, path: string): JsonObject {
  const file = readTreeFile(git, commit, path);
  return file ? readJsonObject(git, file) : {};
}

function readManifest(content: JsonObject): Map<string, DirectPackage> {
  const packages = new Map<string, DirectPackage>();
  for (const field of ["dependencies", "devDependencies"])
    for (const [name, wanted] of Object.entries(asObject(content[field] ?? {})))
      if (!packages.has(name))
        packages.set(name, {
          wanted: asText(wanted),
          development: field === "devDependencies",
        });
  return packages;
}

/** Returns the packages in a lockfile by their folder, such as `node_modules/a/node_modules/b`. */
function readLockfile(content: JsonObject): Map<string, LockedPackage> {
  const packages = new Map<string, LockedPackage>();
  if (Object.keys(content).length === 0) return packages;
  for (const [folder, entry] of readPackages(content)) {
    if (!folder.includes(FOLDER)) continue;
    const [version, resolved, integrity] = [
      "version",
      "resolved",
      "integrity",
    ].map((field) => asText(entry[field] ?? ""));
    packages.set(folder, {
      version: version ?? "",
      identity: JSON.stringify([version, resolved, integrity]),
    });
  }
  return packages;
}

export function readPackageChanges(
  git: Git,
  start: string,
  end: string,
): PackageChanges {
  const unreadable = new Set<string>();
  function read<T>(
    commit: string,
    file: string,
    parse: (content: JsonObject) => Map<string, T>,
  ): Map<string, T> {
    try {
      return parse(readJson(git, commit, file));
    } catch {
      unreadable.add(file);
      return new Map<string, T>();
    }
  }
  function readCommit(commit: string) {
    const direct = read(commit, "package.json", readManifest);
    // npm prefers this file if both exist.
    const shrinkwrap = read(commit, "npm-shrinkwrap.json", readLockfile);
    const lockfile =
      shrinkwrap.size > 0
        ? shrinkwrap
        : read(commit, "package-lock.json", readLockfile);
    for (const [name, details] of direct)
      details.locked = lockfile.get(FOLDER + name);
    return { direct, lockfile };
  }
  const before = readCommit(start);
  const after = readCommit(end);

  const added: PackageChange[] = [];
  const updated: PackageChange[] = [];
  for (const [name, to] of after.direct) {
    const from = before.direct.get(name);
    if (!from) added.push({ name, to });
    else if (
      from.wanted !== to.wanted ||
      // Without an entry on both sides there is nothing to compare.
      (from.locked && to.locked && from.locked.identity !== to.locked.identity)
    )
      updated.push({ name, from, to });
  }

  const knownNames = new Set([...before.lockfile.keys()].map(nameOf));
  const known = new Set(
    [...before.lockfile].map(([folder, { identity }]) =>
      JSON.stringify([nameOf(folder), identity]),
    ),
  );
  const indirect = { added: new Set<string>(), updated: new Set<string>() };
  for (const [folder, { identity }] of after.lockfile) {
    const name = nameOf(folder);
    if (folder === FOLDER + name && after.direct.has(name)) continue;
    if (!knownNames.has(name)) indirect.added.add(name);
    else if (!known.has(JSON.stringify([name, identity])))
      indirect.updated.add(name);
  }

  return {
    direct: [...added, ...updated],
    indirect: { added: indirect.added.size, updated: indirect.updated.size },
    unreadable: [...unreadable],
  };
}
