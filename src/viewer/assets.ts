export interface ViewedAsset {
  /** The name of its folder in `assets/`. */
  readonly name: string;
  readonly kind: "model" | "sound";
  readonly url: string;
}

// Unlike the game, the viewer takes every prepared file in `assets/`, whether code uses it or not.
const files = import.meta.glob<string>("../../assets/*/*.{glb,mp3}", {
  query: "?url&no-inline",
  import: "default",
  eager: true,
});

/** Sorted by name. */
export const viewedAssets: readonly ViewedAsset[] = Object.entries(files).map(
  ([path, url]) => ({
    name: path.split("/").at(-2) ?? path,
    kind: path.endsWith(".glb") ? "model" : "sound",
    url,
  }),
);
