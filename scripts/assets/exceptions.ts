// The one list of exceptions to the hard limits. Agents in factory runs may not change it
// (scripts/factory/refused-changes.ts).
import { existsSync, readFileSync } from "node:fs";
import { isObject } from "../factory/json-files.ts";

export const LIMITS = [
  "file size",
  "licence",
  "triangles",
  "texture size",
] as const;

export type Limit = (typeof LIMITS)[number];
type Exception = { asset: string; limit: Limit; reason: string };

export const EXCEPTIONS_FILE = "assets/exceptions.json";

function findProblem(entry: unknown): string | undefined {
  if (!isObject(entry)) return "not an object";
  for (const field of ["asset", "reason"]) {
    const value = entry[field];
    if (typeof value !== "string" || value.trim() === "")
      return `"${field}" is missing`;
  }
  return LIMITS.some((limit) => limit === entry["limit"])
    ? undefined
    : `"limit" must be one of: ${LIMITS.join(", ")}`;
}

function readList(): unknown[] | undefined {
  if (!existsSync(EXCEPTIONS_FILE)) return [];
  try {
    const list: unknown = JSON.parse(readFileSync(EXCEPTIONS_FILE, "utf8"));
    return Array.isArray(list) ? list : undefined;
  } catch {
    return undefined;
  }
}

/** Entries with problems do not count as exceptions. */
export function readExceptions(): {
  isExcepted: (asset: string, limit: Limit) => boolean;
  problems: string[];
} {
  const list = readList();
  if (!list)
    return {
      isExcepted: () => false,
      problems: [`${EXCEPTIONS_FILE}: not a JSON list`],
    };
  const valid = list.filter(
    (entry): entry is Exception => findProblem(entry) === undefined,
  );
  return {
    isExcepted: (asset, limit) =>
      valid.some((entry) => entry.asset === asset && entry.limit === limit),
    problems: list.flatMap((entry, index) => {
      const problem = findProblem(entry);
      return problem
        ? [`${EXCEPTIONS_FILE}: entry ${index + 1}: ${problem}`]
        : [];
    }),
  };
}
