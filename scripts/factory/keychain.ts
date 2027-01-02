// The keychain of the code owner's Mac, for the secrets of runs there (ADRs 0007 and 0008). They stay
// outside the repo and the containers.
import { spawnSync } from "node:child_process";
import { asObject, type JsonObject } from "./json-files.ts";

/** The keychain can be read, but does not have the item. */
export class NotInKeychain extends Error {}

/** What macOS's program ends with if there is no such item. */
const NOT_FOUND = 44;

/** Runs macOS's program for the keychain, with commands as input so that no argument has a secret. */
function security(input: string, ...args: string[]): string {
  const { status, error, stdout } = spawnSync("security", args, {
    input,
    encoding: "utf8",
    // Not its messages: with commands as input, they could repeat the secret.
    stdio: ["pipe", "pipe", "ignore"],
  });
  if (error)
    throw new Error("There is no keychain here. This works only on a Mac.");
  if (status === NOT_FOUND)
    throw new NotInKeychain("The keychain does not have this item.");
  if (status !== 0) throw new Error("The keychain did not answer.");
  return stdout.trim();
}

/** Throws if the item does not exist or cannot be read. */
export function readFromKeychain(item: string): JsonObject {
  const stored = security("", "find-generic-password", "-s", item, "-w");
  return asObject(JSON.parse(Buffer.from(stored, "base64").toString("utf8")));
}

/** Replaces the item if it exists. */
export function storeInKeychain(item: string, content: JsonObject): void {
  // In one line, because the keychain's program would show several as a number.
  const stored = Buffer.from(JSON.stringify(content)).toString("base64");
  security(`add-generic-password -U -a k-bot -s ${item} -w ${stored}\n`, "-i");
  if (JSON.stringify(readFromKeychain(item)) !== JSON.stringify(content))
    throw new Error("The keychain did not store everything.");
}

export function deleteFromKeychain(item: string): void {
  security("", "delete-generic-password", "-s", item);
}
