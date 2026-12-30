// The model list: the only models on fal.ai that may be used. Agents in factory runs may not change
// it (scripts/factory/refused-changes.ts). docs/assets.md explains the fields.
import { readFileSync } from "node:fs";
import { asObject, isObject, type JsonObject } from "../factory/json-files.ts";
import type { AssetData } from "./asset-data.ts";

export type Generator = {
  /** As `asset.json` names it. */
  name: string;
  /** What it makes. */
  kind: AssetData["kind"];
  /** In US dollars, for a request with the allowed settings. */
  maxPrice?: number;
  /** Without it, the model takes no prompt. */
  promptField?: string;
  /** Settings that take a file; those whose names end with "_urls" take several. */
  files?: string[];
  defaults?: JsonObject;
  /** The allowed values of settings that raise the price or change what the result looks like. */
  allowed?: Record<string, unknown[]>;
  /** fal.ai says so on the page of the model. Otherwise, only its own errors are free. */
  failuresAreFree?: boolean;
};

const LIST_FILE = "scripts/assets/generators.json";

const isGenerator = (value: unknown): value is Generator =>
  // The rest is written by us, and protected from others.
  isObject(value) && typeof value["name"] === "string";

export function readGenerators(file: string | URL): Map<string, Generator> {
  const list = asObject(JSON.parse(readFileSync(file, "utf8")));
  return new Map(
    Object.entries(list).filter((entry): entry is [string, Generator] =>
      isGenerator(entry[1]),
    ),
  );
}

export function findGenerator(model: string): Generator {
  const generators = readGenerators(LIST_FILE);
  const generator = generators.get(model);
  if (!generator)
    throw new Error(
      `"${model}" is not in the model list, ${LIST_FILE}:\n${[...generators.keys()].join("\n")}`,
    );
  return generator;
}

/** Anything fal.ai would fetch or that belongs into `--file`. */
const ADDRESS = /:\/\/|^\s*(data:|\/\/)/i;

function containsAddress(value: unknown): boolean {
  if (typeof value === "string") return ADDRESS.test(value);
  if (typeof value !== "object" || value === null) return false;
  return Object.values(value).some(containsAddress);
}

/** Adds the defaults. Throws if a setting is not allowed. */
export function completeSettings(
  { allowed = {}, defaults, files = [], promptField }: Generator,
  chosen: JsonObject,
): JsonObject {
  for (const [name, value] of Object.entries(chosen)) {
    if (name === promptField) throw new Error(`Use --prompt for "${name}"`);
    if (files.includes(name) || containsAddress(value))
      throw new Error(
        `"${name}" must not be a link or an embedded file. Send files with --file=<name>=<path>`,
      );
    const values = Object.hasOwn(allowed, name) ? allowed[name] : undefined;
    if (values && !values.includes(value))
      throw new Error(
        `"${name}" must be one of ${JSON.stringify(values)}: ${LIST_FILE} allows nothing else`,
      );
  }
  return { ...defaults, ...chosen };
}
