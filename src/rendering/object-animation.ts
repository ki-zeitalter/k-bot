import {
  AnimationMixer,
  LoopOnce,
  type AnimationAction,
  type AnimationClip,
  type Object3D,
} from "three";
import { STEPS_PER_SECOND } from "../simulation/index.ts";

export interface ObjectClipPlayer {
  /** Starts playing `clipName` once from game time `startStep`, if this Part's model has it. */
  trigger(clipName: string, startStep: number): void;
  /** Advances the playing clip to `effectiveStep`, stopping once finished. */
  apply(effectiveStep: number): void;
  dispose(): void;
}

/** Plays decorative one-shot animation clips triggered by `self.playAnimation(clip)` on game time. */
export function createObjectClipPlayer(
  object: Object3D,
  clips: readonly AnimationClip[],
): ObjectClipPlayer {
  const mixer = new AnimationMixer(object);
  const actions = new Map<string, AnimationAction>();
  for (const clip of clips) {
    actions.set(clip.name, mixer.clipAction(clip));
  }

  let active: {
    readonly action: AnimationAction;
    readonly duration: number;
    readonly startStep: number;
  } | null = null;

  return {
    trigger(clipName, startStep) {
      const action = actions.get(clipName);
      if (!action) return;
      active?.action.stop();
      action.setLoop(LoopOnce, 1);
      action.clampWhenFinished = false;
      action.reset();
      action.play();
      active = {
        action,
        duration: action.getClip().duration,
        startStep,
      };
    },
    apply(effectiveStep) {
      if (!active) return;
      const elapsed = Math.max(
        0,
        (effectiveStep - active.startStep) / STEPS_PER_SECOND,
      );
      if (elapsed >= active.duration) {
        active.action.stop();
        mixer.update(0);
        active = null;
        return;
      }
      mixer.setTime(elapsed);
    },
    dispose() {
      mixer.stopAllAction();
      active = null;
    },
  };
}
