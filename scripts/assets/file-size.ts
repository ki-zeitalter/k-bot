import type { AssetData } from "./asset-data.ts";

export const MB = 1024 ** 2;

/** The largest file, in MB, that an asset of this kind may have. */
export const maxMegabytes = (kind?: AssetData["kind"]) =>
  kind === "music" ? 2 : 1;
