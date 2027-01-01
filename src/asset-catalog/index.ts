import type { AssetKind } from "./types.ts";

export type { AssetKind } from "./types.ts";

export interface AssetEntry {
  /** Folder name in `assets/`. */
  readonly name: string;
  readonly kind: AssetKind;
  readonly url: string;
}

const assetFiles = import.meta.glob<string>(
  ["../../assets/*/*.{glb,mp3,webp}", "!../../assets/*/reference.webp"],
  {
    query: "?url&no-inline",
    import: "default",
    eager: true,
  },
);

function kindFromPath(path: string): AssetKind {
  if (path.endsWith(".glb")) return "model";
  if (path.endsWith(".mp3")) return "sound";
  return "image";
}

function buildCatalog(): ReadonlyMap<string, AssetEntry> {
  const entries = new Map<string, AssetEntry>();
  for (const [path, url] of Object.entries(assetFiles)) {
    const name = path.split("/").at(-2);
    if (!name) continue;
    entries.set(name, { name, kind: kindFromPath(path), url });
  }
  return entries;
}

/** Every prepared Asset in `assets/`, indexed by its folder name. */
export const assetCatalog: ReadonlyMap<string, AssetEntry> = buildCatalog();

export function getAsset(name: string): AssetEntry | undefined {
  return assetCatalog.get(name);
}
