// What agents may not do to the project's packages. The game's packages may change, but only to
// what the npm registry has under their own name. The packages that build and check the project stay
// as they are: another version, or other code under the same name, could let anything pass.
import { isDeepStrictEqual } from "node:util";
import { asObject, asText, type JsonObject } from "./json-files.ts";
import {
  commandsOf,
  foldersOf,
  nameOf,
  readPackages,
  type LockedPackages,
} from "./lockfile.ts";

/** `subject` is the package in question, a text the agent may have chosen. */
export type PackageProblem = { reason: string; subject?: string };

const MORE_THAN_PACKAGES =
  "more than `dependencies` and `devDependencies` changed";
const TOOL_CHANGED = "a package that builds or checks the project changed";
const NOT_FROM_REGISTRY =
  "a package does not come from the npm registry under its own name";
const TAKES_COMMAND =
  "a package installs a command that the checks use or that is not a plain name";

/** The only parts of a `package.json` that agents may change. */
const OPEN_FIELDS = ["dependencies", "devDependencies"] as const;

/** A version, range or tag. Files, links, git, URLs, folders and other names (`npm:`) have more. */
const REGISTRY_SPECIFIER =
  /^(?!\.)(?!.*\.(?:tgz|tar|tar\.gz)$)[\w.\-+^~<>=|* ]+$/i;

/** Commands of the machine that the checks use. The folder of the packages' commands comes first. */
const MACHINE_COMMANDS = [
  "bash",
  "env",
  "git",
  "node",
  "npm",
  "npx",
  "repowise",
  "sh",
];

function without(object: JsonObject, fields: readonly string[]): JsonObject {
  return Object.fromEntries(
    Object.entries(object).filter(([name]) => !fields.includes(name)),
  );
}

function packagesIn(manifest: JsonObject, field: string): Map<string, unknown> {
  return new Map(Object.entries(asObject(manifest[field] ?? {})));
}

/**
 * The names of the packages that build and check the project: all for development, except those with
 * nothing but types. Therefore, a new tool is protected without being named here.
 */
function toolsOf(manifest: JsonObject): string[] {
  return [...packagesIn(manifest, "devDependencies").keys()].filter(
    (name) => !name.startsWith("@types/"),
  );
}

/** Compares two versions of a `package.json`, or of the copy of it in the lockfile. */
export function findManifestProblem(
  before: JsonObject,
  after: JsonObject,
): PackageProblem | undefined {
  if (
    !isDeepStrictEqual(
      without(before, OPEN_FIELDS),
      without(after, OPEN_FIELDS),
    )
  )
    return { reason: MORE_THAN_PACKAGES };

  const tools = toolsOf(before);
  for (const field of OPEN_FIELDS) {
    const old = packagesIn(before, field);
    const now = packagesIn(after, field);
    for (const name of tools)
      if (old.get(name) !== now.get(name))
        return { reason: TOOL_CHANGED, subject: name };
    for (const [name, wanted] of now)
      if (old.get(name) !== wanted && !REGISTRY_SPECIFIER.test(asText(wanted)))
        return { reason: NOT_FROM_REGISTRY, subject: name };
  }
  return undefined;
}

/** These say only who needs a package, which changes when the game needs it, too. */
const MARKS = ["dev", "optional", "devOptional", "peer"];

const PACKAGE_FOLDER =
  /^node_modules\/(?:@[\w~-][\w.~-]*\/)?[\w~-][\w.~-]*(?:\/node_modules\/(?:@[\w~-][\w.~-]*\/)?[\w~-][\w.~-]*)*$/;

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;

/** Whether `npm ci` would install the package that the folder names, from the npm registry. */
function comesFromRegistry(folder: string, entry: JsonObject): boolean {
  const name = nameOf(folder);
  const version = entry["version"];
  if (
    !PACKAGE_FOLDER.test(folder) ||
    typeof version !== "string" ||
    !EXACT_VERSION.test(version) ||
    entry["link"] !== undefined ||
    (entry["name"] !== undefined && entry["name"] !== name)
  )
    return false;
  // Part of the package around it, so npm downloads nothing for it.
  if (entry["inBundle"] === true && entry["resolved"] === undefined)
    return true;
  const file = `${name.slice(name.indexOf("/") + 1)}-${version.replace(/\+.*/, "")}.tgz`;
  return (
    entry["resolved"] === `https://registry.npmjs.org/${name}/-/${file}` &&
    typeof entry["integrity"] === "string"
  );
}

function findToolProblem(
  before: LockedPackages,
  after: LockedPackages,
  tools: Set<string>,
): PackageProblem | undefined {
  for (const folder of tools)
    if (
      !isDeepStrictEqual(
        without(before.get(folder) ?? {}, MARKS),
        without(after.get(folder) ?? {}, MARKS),
      )
    )
      return { reason: TOOL_CHANGED, subject: folder };
  // Inside a tool's folder, a new package would take the place of the one the tool uses now.
  for (const folder of after.keys())
    if (
      !before.has(folder) &&
      [...tools].some((tool) => folder.startsWith(`${tool}/`))
    )
      return { reason: TOOL_CHANGED, subject: folder };
  return undefined;
}

/** Compares two versions of the `package-lock.json` in the top folder. */
export function findLockfileProblem(
  before: JsonObject,
  after: JsonObject,
): PackageProblem | undefined {
  if (
    !isDeepStrictEqual(
      without(before, ["packages"]),
      without(after, ["packages"]),
    )
  )
    return { reason: "more than the list of packages changed" };

  const old = readPackages(before);
  const now = readPackages(after);
  const project = old.get("") ?? {};
  const projectProblem = findManifestProblem(project, now.get("") ?? {});
  if (projectProblem) return projectProblem;

  const tools = foldersOf(old, toolsOf(project));
  const toolProblem = findToolProblem(old, now, tools);
  if (toolProblem) return toolProblem;

  const reserved = new Set([
    ...MACHINE_COMMANDS,
    ...[...tools].flatMap((folder) => commandsOf(old.get(folder) ?? {})),
  ]);
  for (const [folder, entry] of now) {
    if (
      folder === "" ||
      tools.has(folder) ||
      isDeepStrictEqual(old.get(folder), entry)
    )
      continue;
    if (!comesFromRegistry(folder, entry))
      return { reason: NOT_FROM_REGISTRY, subject: folder };
    // npm uses only the last part of a command that is written as a path.
    if (
      commandsOf(entry).some(
        (command) => reserved.has(command) || !/^[\w.-]+$/.test(command),
      )
    )
      return { reason: TAKES_COMMAND, subject: folder };
  }
  return undefined;
}
