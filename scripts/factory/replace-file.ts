import { renameSync, writeFileSync } from "node:fs";

/** Writes a file in one step, so that a program that reads it meanwhile never sees half of it. */
export function replaceFile(file: string, text: string): void {
  writeFileSync(`${file}-new`, text);
  renameSync(`${file}-new`, file);
}
