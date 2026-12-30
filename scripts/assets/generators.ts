// The model list: the only models on fal.ai that may be used. Agents in factory runs may not change
// it (scripts/factory/refused-changes.ts). docs/assets.md explains the fields.
import { readFileSync } from "node:fs";
import { asObject, isObject, type JsonObject } from "../factory/json-files.ts";
import type { AssetData } from "./asset-data.ts";
import { UsageError } from "./command.ts";

export type Generator = {
  /** As `asset.json` names it. */
  name: string;
  /** What it makes. */
  kind: AssetData["kind"];
  /** In US dollars, for a request with the allowed settings. */
  maxPrice?: number;
  /** Without it, the model takes no prompt. */
  promptField?: string;
  /** In characters, for models whose price depends on it. */
  maxPromptLength?: number;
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

/**
 * What fal.ai or a generator could fetch, in the spellings that programs accept, such as
 * `https:example.com`, or that belongs into `--file`. "data:" also occurs inside of normal texts.
 */
const ADDRESS =
  /\b(https?|ftp|file|s3|gs):|:[\\/]{2}|\bwww\.|^\s*(data:|[\\/]{2})/i;

export function containsAddress(value: unknown): boolean {
  // Programs that read addresses leave out line ends and tabs.
  if (typeof value === "string")
    return ADDRESS.test(value.replaceAll(/[\t\r\n]/g, ""));
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).flat().some(containsAddress);
}

/** Throws if the model cannot take the prompt, or not for its maximum price. */
export function checkPrompt(
  model: string,
  { promptField, maxPromptLength = Infinity }: Generator,
  prompt: string,
): void {
  if (promptField && !prompt.trim())
    throw new UsageError(`${model} needs a --prompt.`);
  if (!promptField && prompt) throw new UsageError(`${model} takes no prompt.`);
  if (prompt.length > maxPromptLength)
    throw new UsageError(
      `${model} takes a prompt of at most ${maxPromptLength} characters.`,
    );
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
