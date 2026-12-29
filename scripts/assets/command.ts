// What the commands that prepare an asset have in common.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Document } from "@gltf-transform/core";
import { writeModel } from "./model-files.ts";

/** The caller got the arguments wrong. */
export class UsageError extends Error {}

/** Node's own errors about arguments, such as an unknown option. */
const isArgumentError = (error: Error) =>
  "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS_");

/** Raw files may have cost money. */
export function refuseToOverwrite(output: string, inputs: string[]) {
  const input = inputs.find((path) => resolve(path) === resolve(output));
  if (input !== undefined)
    throw new Error(`Choose another output: it would overwrite ${input}`);
}

/** Shows an error as a message, not as a stack, and exits with 1. */
export async function runCommand(usage: string, main: () => Promise<void>) {
  try {
    await main();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    if (error instanceof UsageError || isArgumentError(error))
      console.error(`Usage: ${usage}`);
    process.exitCode = 1;
  }
}

export function parseFiles(
  files: string[],
  extension: ".glb" | ".mp3",
): { input: string; output: string } {
  const [input, output, ...others] = files;
  if (!input || !output || others.length > 0)
    throw new UsageError("Name one file to read and one to write.");
  if (!output.toLowerCase().endsWith(extension))
    throw new UsageError(`"${output}" must end with ${extension}`);
  return { input, output };
}

export function parseNumber(option: string, value: string): number {
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number))
    throw new UsageError(`--${option} must be a number, not "${value}"`);
  return number;
}

export async function saveModel(path: string, model: Document) {
  mkdirSync(dirname(path), { recursive: true });
  await writeModel(path, model);
}
