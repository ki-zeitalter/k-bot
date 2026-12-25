// What all scripts that use the factory image have to agree on.
import { fileURLToPath } from "node:url";

/** Built by `build-image.ts` in every run and never published. */
export const IMAGE = "k-bot-factory";

/** On every container of the factory, so that the workflow finds those still running. */
export const CONTAINER_LABEL = "k-bot-factory-container";

/** Exit code if the container did not run its command; also used by docker and the entrypoint. */
export const NOT_STARTED = 125;

/** The folder with all scripts, from `main`. */
export const SCRIPTS_DIR = fileURLToPath(new URL("..", import.meta.url)).replace(
  /\/$/,
  "",
);
