// What the service on the code owner's Mac has to remember when it restarts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAC_HOME } from "./mac-lock.ts";
import { replaceFile } from "./replace-file.ts";

/** Keeps a value in a file of this name. */
export function createMemory<Value>(name: string, empty: Value) {
  const file = join(MAC_HOME, name);
  return {
    read(): Value {
      try {
        const value: Value = JSON.parse(readFileSync(file, "utf8"));
        return value;
      } catch {
        // There is none yet, or it cannot be read. Better forget it than never start.
        return empty;
      }
    },
    write: (value: Value) => replaceFile(file, JSON.stringify(value)),
  };
}
