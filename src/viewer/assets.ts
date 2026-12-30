export interface ViewedAsset {
  /** The name of its folder in `assets/`. */
  readonly name: string;
  /** "other" is what the viewer cannot show, such as a texture. */
  readonly kind: "model" | "sound" | "other";
  readonly url: string;
}

const folderOf = (path: string) => path.split("/").at(-2) ?? path;

// Unlike the game, the viewer takes every asset in `assets/`, whether code uses it or not.
const files = Object.entries(
  import.meta.glob<string>("../../assets/*/*.{glb,mp3}", {
    query: "?url&no-inline",
    import: "default",
    eager: true,
  }),
);
// Only their paths are used. They are not loaded.
const dataFiles = Object.keys(import.meta.glob("../../assets/*/asset.json"));

const shown = files.map(([path, url]): ViewedAsset => ({
  name: folderOf(path),
  kind: path.endsWith(".glb") ? "model" : "sound",
  url,
}));
const others = dataFiles
  .map(folderOf)
  .filter((name) => shown.every((asset) => asset.name !== name))
  .map((name): ViewedAsset => ({ name, kind: "other", url: "" }));

/** Sorted by name. */
export const viewedAssets: readonly ViewedAsset[] = [
  ...shown,
  ...others,
].toSorted((a, b) => (a.name < b.name ? -1 : 1));
