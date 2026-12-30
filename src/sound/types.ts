import type { Position } from "../simulation/index.ts";

export type SoundName = "landing" | "station-hum";

export interface StartedSound {
  readonly name: SoundName;
  readonly loop: boolean;
  readonly position?: Position;
}
