// Runs the asset relay in a container of its own, next to that of the agent (ADR 0008).
import { startRelayProgram, type Relay } from "../relay/start.ts";

/** The queue and the prices of fal.ai, and where it keeps the files of results. */
export const FAL_HOSTS = [
  "queue.fal.run",
  "api.fal.ai",
  "v3.fal.media",
  "v3b.fal.media",
];

/** Like `startRelay`, but with the fal.ai key and the asset limit from this process's environment. */
export const startAssetRelay = (folder: string): Promise<Relay> =>
  startRelayProgram(folder, {
    program: new URL("asset-relay.ts", import.meta.url),
    settings: ["FACTORY_FAL_KEY", "FACTORY_ASSET_LIMIT_USD"],
    hosts: FAL_HOSTS,
  });
