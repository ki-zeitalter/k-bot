import { AnimationMixer, type AnimationAction } from "three";
import {
  STEPS_PER_SECOND,
  type Movement,
  type SimulationState,
} from "../simulation/index.ts";
import type { LoadedModel } from "./assets.ts";
import type { Interpolation } from "./interpolation.ts";

export type ClipName = "idle" | "walk" | "run";

const CLIP_FOR_MOVEMENT: Record<Movement, ClipName> = {
  standing: "idle",
  walking: "walk",
  running: "run",
};

/** Ground speed in meters per second at which each movement clip plays at 1x without foot sliding, measured from the android's clips. */
const CLIP_BASE_SPEED: Record<Exclude<ClipName, "idle">, number> = {
  walk: 1.5,
  run: 5.4,
};

function isClipName(name: string): name is ClipName {
  return name === "idle" || name === "walk" || name === "run";
}

function clipTimeFor(
  clip: ClipName,
  state: SimulationState,
  interpolation?: Interpolation,
): number {
  const alpha = interpolation?.alpha ?? 1;
  const prev = interpolation?.previous ?? state;
  if (clip === "idle") {
    const step = prev.step + (state.step - prev.step) * alpha;
    return step / STEPS_PER_SECOND;
  }
  const distance =
    prev.android.distance +
    (state.android.distance - prev.android.distance) * alpha;
  return distance / CLIP_BASE_SPEED[clip];
}

export interface CharacterAnimation {
  /** Name of the clip currently playing, or null when the model holds a still pose. */
  readonly clip: ClipName | null;
  /** Applies the matching clip at the Simulation's game time, or restores the rest pose. */
  apply(state: SimulationState, interpolation?: Interpolation): void;
  /** Stops all active clips and uncaches the mixer root. */
  dispose(): void;
}

export function createCharacterAnimation(
  model: LoadedModel,
): CharacterAnimation {
  const mixer = new AnimationMixer(model.object);
  const actions = new Map<ClipName, AnimationAction>();
  for (const clip of model.clips) {
    if (isClipName(clip.name)) actions.set(clip.name, mixer.clipAction(clip));
  }

  let disposed = false;
  let active: {
    readonly name: ClipName;
    readonly action: AnimationAction;
  } | null = null;

  return {
    get clip() {
      return active?.name ?? null;
    },
    apply(state, interpolation) {
      if (disposed) return;
      const wanted = CLIP_FOR_MOVEMENT[state.android.movement];
      const nextAction = actions.get(wanted) ?? null;

      if (nextAction !== (active?.action ?? null)) {
        active?.action.stop();
        active = nextAction ? { name: wanted, action: nextAction } : null;
        active?.action.play();
      }

      if (active) {
        mixer.setTime(clipTimeFor(active.name, state, interpolation));
      } else {
        mixer.update(0);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mixer.stopAllAction();
      mixer.uncacheRoot(model.object);
      active = null;
    },
  };
}
