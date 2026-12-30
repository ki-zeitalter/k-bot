// Turns a raw image, whether generated, handmade or third-party, into a WebP file for the game:
//
//   node scripts/assets/prepare-image.ts <raw image> <prepared.webp> [--size=<pixels>]
//
// docs/assets.md explains the size.
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import {
  parseFiles,
  parseNumber,
  refuseToOverwrite,
  runCommand,
  UsageError,
} from "./command.ts";
import { MAX_TEXTURE_SIZE } from "./model-check.ts";

const USAGE =
  "npm run assets:prepare-image -- <raw image> <prepared.webp> [--size=<pixels>]";

function parseSize(value?: string): number {
  if (value === undefined) return MAX_TEXTURE_SIZE;
  const size = parseNumber("size", value);
  if (!Number.isInteger(size) || size < 1)
    throw new UsageError("--size must be a whole number of at least 1");
  return size;
}

await runCommand(USAGE, async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { size: { type: "string" } },
  });
  const { input, output } = parseFiles(positionals, ".webp");
  const size = parseSize(values.size);
  refuseToOverwrite(output, [input]);
  if (!existsSync(input)) throw new Error(`${input} does not exist`);

  mkdirSync(dirname(output), { recursive: true });
  const written = await sharp(input)
    .resize(size, size, { fit: "inside", withoutEnlargement: true })
    .webp()
    .toFile(output);
  console.log(
    `${output} written: ${written.width} × ${written.height} pixels, ${Math.ceil(written.size / 1024)} KB`,
  );
});
