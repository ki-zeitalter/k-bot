import type { Position } from "../simulation/index.ts";

export type SoundName = string;

export interface StartedSound {
  readonly name: SoundName;
  readonly loop: boolean;
  readonly position?: Position;
  readonly object?: string;
}
