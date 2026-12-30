// Records how an asset was generated: in `asset.json`, and for each result in a file beside it. From
// that file, a later request that uses the result knows the steps before it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isObject, type JsonObject } from "../factory/json-files.ts";
import {
  isStepList,
  MESHY_CREDIT,
  parseAssetData,
  usesMeshy,
  type AssetData,
  type Step,
} from "./asset-data.ts";
import { ASSETS, DATA_FILE } from "./asset-folders.ts";

const OUR_LICENCE = "CC BY-NC-SA 4.0";

export const dataFile = (asset: string) => join(ASSETS, asset, DATA_FILE);

/** `supply-crate` becomes "Supply crate". */
const titleOf = (asset: string) =>
  asset.charAt(0).toUpperCase() + asset.slice(1).replaceAll("-", " ");

export function readRecord(asset: string): JsonObject {
  const file = dataFile(asset);
  if (!existsSync(file)) return {};
  try {
    const data: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (isObject(data)) return data;
  } catch {
    // Reported below
  }
  throw new Error(`${file} is not a JSON object. Correct or delete it first.`);
}

const stepsFile = (folder: string) => join(folder, "steps.json");

export const saveSteps = (folder: string, steps: Step[]) => {
  writeFileSync(stepsFile(folder), `${JSON.stringify(steps, null, 2)}\n`);
};

/** The steps that led to the results in a folder, if it says so. */
export function readSteps(folder: string): Step[] | undefined {
  const file = stepsFile(folder);
  if (!existsSync(file)) return undefined;
  const steps: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (isStepList(steps)) return steps;
  throw new Error(`${file} is not a list of steps.`);
}

function findCredit(existing: unknown, steps: Step[]): unknown {
  if (!usesMeshy(steps))
    return existing === MESHY_CREDIT ? undefined : existing;
  return String(existing).includes(MESHY_CREDIT) ? existing : MESHY_CREDIT;
}

/**
 * Describes the newest result, and keeps what does not depend on it. Returns what is still missing
 * or wrong.
 */
export function recordSteps(
  asset: string,
  kind: AssetData["kind"],
  steps: Step[],
): string[] {
  const { title, origin, ...others } = readRecord(asset);
  const isReplaced = origin !== undefined && origin !== "generated";
  const { author, licence, creditLine }: JsonObject = isReplaced ? {} : others;
  const content = JSON.stringify(
    {
      title: title ?? titleOf(asset),
      kind,
      origin: "generated",
      author,
      licence: licence ?? OUR_LICENCE,
      creditLine: findCredit(creditLine, steps),
      steps,
    },
    null,
    2,
  );
  const file = dataFile(asset);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${content}\n`);
  const parsed = parseAssetData(content);
  return "problems" in parsed ? parsed.problems : [];
}
