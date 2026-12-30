// The developer's fal.ai key and spending limits, stored by `scripts/agent-container fal-login`.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isObject } from "../factory/json-files.ts";

const FOLDER = join(homedir(), ".config/fal");

export const SPENDING_FILE = join(FOLDER, "spending.sqlite");

const LOGIN =
  "The developer can store both on their computer: scripts/agent-container fal-login";

const read = (name: string) => {
  const file = join(FOLDER, name);
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
};

export function readKey(): string {
  const key = read("key");
  if (!key) throw new Error(`There is no fal.ai key. ${LOGIN}`);
  return key;
}

/** In US dollars. */
export function readLimit(branch: string): number {
  const limits: unknown = JSON.parse(read("limits.json") || "{}");
  if (isObject(limits)) {
    const { branches } = limits;
    const limit =
      isObject(branches) && Object.hasOwn(branches, branch)
        ? branches[branch]
        : limits["default"];
    if (typeof limit === "number") return limit;
  }
  throw new Error(`There is no spending limit. ${LOGIN}`);
}
