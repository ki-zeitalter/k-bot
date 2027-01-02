export type AssetKind = "model" | "sound" | "image";

export interface AssetEntry {
  /** Folder name in `assets/`. */
  readonly name: string;
  readonly kind: AssetKind;
  readonly url: string;
}
