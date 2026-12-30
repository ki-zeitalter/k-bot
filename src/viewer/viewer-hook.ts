export type ViewName = "game-size" | "close-up";

/** Where a close-up looks from, in degrees: 0 is in front of the model, 90 on its left. */
export interface Side {
  readonly turn: number;
  readonly tilt: number;
}

export interface Picture {
  readonly view: ViewName;
  readonly side?: Side;
  /** A clip and the moment in it, in seconds. Without it, the model holds a still pose. */
  readonly clip?: { readonly name: string; readonly time: number };
}

/** Lets `npm run assets:pictures` take the same pictures each time. */
export interface ViewerHook {
  /** Every asset that can be shown, even while the chosen one is loading. */
  readonly models: readonly string[];
  /** The clips of the model that is shown. Empty until it has loaded. */
  readonly clips: readonly {
    readonly name: string;
    readonly duration: number;
  }[];
  /** Stops all movement and shows this picture alone, without the controls. */
  pose(picture: Picture): void;
}

declare global {
  interface Window {
    assetViewer?: ViewerHook;
  }
}
