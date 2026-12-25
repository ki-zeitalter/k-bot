import { existsSync, lstatSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Checks that a file from the container is a regular file in its place. A link could make a later
 * step read a file from outside the container. `folder` is what the container could write to.
 */
export function isRegularFileIn(folder: string, file: string): boolean {
  return (
    existsSync(file) &&
    lstatSync(file).isFile() &&
    realpathSync(file) === join(realpathSync(folder), relative(folder, file))
  );
}
