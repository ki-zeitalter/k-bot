// The factory's own fal.ai key and the asset limit of a run on the code owner's Mac (ADR 0008). Both are
// in the keychain, outside the repo and the containers.
//
//   node scripts/factory/fal-key.ts store    asks for both and replaces what is stored
//   node scripts/factory/fal-key.ts delete   deletes both here; the key stays valid at fal.ai
import { spawnSync } from "node:child_process";
import { asText } from "./json-files.ts";
import {
  deleteFromKeychain,
  readFromKeychain,
  storeInKeychain,
} from "./keychain.ts";

const KEYCHAIN_ITEM = "k-bot-factory-fal";

/** Like the spend limit, so that a log can be searched for it: docs/software-factory/configuration.md. */
const LIMIT = /^\d+\.\d[1-9]$/;
const KEY = /^[^\s:]+:[^\s:]+$/;

/** What a run that generates assets needs, as variables of its stages. */
export type AssetSecrets = {
  FACTORY_FAL_KEY: string;
  FACTORY_ASSET_LIMIT_USD: string;
};

/** Throws with what to do if one is missing. */
export function readAssetSecrets(): AssetSecrets {
  try {
    const { key, limit } = readFromKeychain(KEYCHAIN_ITEM);
    return {
      FACTORY_FAL_KEY: asText(key),
      FACTORY_ASSET_LIMIT_USD: asText(limit),
    };
  } catch (error) {
    throw new Error(
      "The ticket asks for assets, but the factory's fal.ai key and the asset limit could not be read from the keychain. Store them: node scripts/factory/fal-key.ts store",
      { cause: error },
    );
  }
}

/** Asks on the terminal. bash can hide what is typed. */
function ask(question: string, isSecret = false): string {
  const { stdout, error } = spawnSync(
    "bash",
    [
      "-c",
      `read -r ${isSecret ? "-s" : ""} -p "$1" answer; echo >&2; printf %s "$answer"`,
      "bash",
      question,
    ],
    { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] },
  );
  if (error) throw error;
  return stdout.trim();
}

function store(): void {
  const limit = ask("Asset limit for each run, in US dollars: ");
  if (!LIMIT.test(limit))
    throw new Error(
      "The limit needs two decimals, the last one not 0, such as 1.23. Nothing was stored.",
    );
  const key = ask(
    "The factory's own fal.ai key, with only the API permissions: ",
    true,
  );
  if (!KEY.test(key))
    throw new Error("This is no key of fal.ai. Nothing was stored.");
  storeInKeychain(KEYCHAIN_ITEM, { key, limit });
  console.log("The key and the limit are in the keychain.");
}

function remove(): void {
  deleteFromKeychain(KEYCHAIN_ITEM);
  console.log(
    "The key and the limit are deleted here. The key stays valid until you delete it at https://fal.ai/dashboard/keys",
  );
}

if (import.meta.main) {
  const ACTIONS: Record<string, () => void> = { store, delete: remove };
  const action = ACTIONS[process.argv[2] ?? ""];
  try {
    if (!action || process.argv.length !== 3)
      throw new Error("Usage: fal-key.ts store|delete");
    action();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
