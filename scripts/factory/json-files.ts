// Reads JSON files from commits. An agent may have written them, malformed on purpose.
import type { Git } from "./git.ts";
import type { TreeFile } from "./tree-changes.ts";

export type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asObject(value: unknown): JsonObject {
  if (!isObject(value)) throw new Error("Not an object");
  return value;
}

export function asText(value: unknown): string {
  if (typeof value !== "string") throw new Error("Not a string");
  return value;
}

/** Far more than the real files need. */
const MAX_FILE_SIZE = 20 * 1024 ** 2;

/** Reads a file that holds one JSON object. Throws if it is anything else, such as a link. */
export function readJsonObject(git: Git, file: TreeFile): JsonObject {
  if (!file.mode.startsWith("100")) throw new Error("Not a regular file");
  if (Number(git("cat-file", "-s", file.blob)) > MAX_FILE_SIZE)
    throw new Error("Too large");
  return asObject(JSON.parse(git("cat-file", "blob", file.blob)));
}
