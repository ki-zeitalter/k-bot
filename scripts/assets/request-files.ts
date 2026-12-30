// Files that a request to fal.ai carries inside itself, so that fal.ai fetches nothing.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname } from "node:path";
import type { JsonObject } from "../factory/json-files.ts";
import type { Step } from "./asset-data.ts";
import { readSteps } from "./asset-steps.ts";
import type { Generator } from "./generators.ts";

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".glb": "model/gltf-binary",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
};

/** The estimate API refuses embedded files, and does not need them. */
export const PLACEHOLDER = "https://example.com/file";

export type NamedFile = { name: string; path: string };

function embed(path: string): string {
  const type = TYPES[extname(path).toLowerCase()];
  if (!type)
    throw new Error(
      `${path}: the type must be one of ${Object.keys(TYPES).join(", ")}`,
    );
  if (!existsSync(path)) throw new Error(`${path} does not exist`);
  return `data:${type};base64,${readFileSync(path).toString("base64")}`;
}

/** One entry per setting, with `convert` applied to its files. */
function toSettings(
  files: NamedFile[],
  convert: (path: string) => string,
): JsonObject {
  return Object.fromEntries(
    [...Map.groupBy(files, ({ name }) => name)].map(([name, group]) => {
      const values = group.map(({ path }) => convert(path));
      if (name.endsWith("_urls")) return [name, values];
      if (values.length > 1) throw new Error(`"${name}" takes only one file`);
      return [name, values[0]];
    }),
  );
}

export function readRequestFiles(generator: Generator, files: NamedFile[]) {
  const accepted = generator.files ?? [];
  const wrong = files.find(({ name }) => !accepted.includes(name));
  if (wrong)
    throw new Error(
      `"${wrong.name}" takes no file. Settings of this model that do: ${accepted.join(", ") || "none"}`,
    );
  const steps: Step[] = [];
  const unknown: string[] = [];
  const folders = Map.groupBy(files, ({ path }) => dirname(path));
  for (const [folder, group] of folders) {
    const known = readSteps(folder);
    if (known) steps.push(...known);
    else unknown.push(...group.map(({ path }) => path));
  }
  return {
    embedded: toSettings(files, embed),
    placeholders: toSettings(files, () => PLACEHOLDER),
    names: toSettings(files, (path) => basename(path)),
    /** The steps that led to the files. */
    steps,
    /** Files nothing is known about. */
    unknown,
  };
}
