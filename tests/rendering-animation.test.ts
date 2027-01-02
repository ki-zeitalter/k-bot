import {
  AnimationClip,
  AnimationMixer,
  Group,
  Mesh,
  NumberKeyframeTrack,
} from "three";
import { afterEach, expect, test, vi } from "vitest";
import {
  createCharacterAnimation,
  type ClipName,
} from "../src/rendering/character-animation.ts";
import { createObjectClipPlayer } from "../src/rendering/object-animation.ts";
import type { Movement, SimulationState } from "../src/simulation/index.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

function makeSimulationState(
  step: number,
  movement: Movement,
  distance: number,
): SimulationState {
  return {
    step,
    bounds: { minX: -10, minZ: -10, maxX: 10, maxZ: 10 },
    outcome: { status: "running" },
    android: {
      id: "android-1",
      position: { x: 0, y: 0, z: 0 },
      facing: { x: 0, z: 1 },
      movement,
      distance,
    },
    objects: [],
    randomState: 1,
    queue: [],
    movements: [],
    waits: [],
    routines: {},
    disabledObjects: [],
    removedObjects: [],
    nextWaitId: 1,
    nextRoutineId: 1,
  };
}

function makeAnimatedModel(clipNames: readonly ClipName[]) {
  const root = new Group();
  const body = new Mesh();
  body.name = "body";
  root.add(body);
  const clips = clipNames.map(
    (name) =>
      new AnimationClip(name, 1, [
        new NumberKeyframeTrack("body.position[x]", [0, 1], [0, 10]),
      ]),
  );
  return { root, body, clips };
}

test("CharacterAnimation.dispose stops clips, restores rest pose, and uncaches the mixer root", () => {
  const uncacheRoot = vi.spyOn(AnimationMixer.prototype, "uncacheRoot");
  const { root, body, clips } = makeAnimatedModel(["idle", "walk"]);
  const animation = createCharacterAnimation({ object: root, clips });

  animation.apply(makeSimulationState(15, "walking", 0.75));
  expect(animation.clip).toBe("walk");
  expect(body.position.x).toBeCloseTo(5);

  animation.dispose();
  expect(animation.clip).toBeNull();
  expect(body.position.x).toBeCloseTo(0);
  expect(uncacheRoot).toHaveBeenCalledTimes(1);
  expect(uncacheRoot).toHaveBeenCalledWith(root);

  // Subsequent apply and dispose calls are ignored.
  animation.apply(makeSimulationState(30, "walking", 1.5));
  expect(animation.clip).toBeNull();
  expect(body.position.x).toBeCloseTo(0);
  animation.dispose();
  expect(uncacheRoot).toHaveBeenCalledTimes(1);
});

test("ObjectClipPlayer.dispose stops active clips, restores original state, and uncaches the mixer root", () => {
  const uncacheRoot = vi.spyOn(AnimationMixer.prototype, "uncacheRoot");
  const root = new Group();
  const door = new Mesh();
  door.name = "door";
  root.add(door);
  const clip = new AnimationClip("open", 1, [
    new NumberKeyframeTrack("door.position[x]", [0, 1], [0, 4]),
  ]);

  const player = createObjectClipPlayer(root, [clip]);
  player.play("open", 0);
  player.apply(30);
  expect(door.position.x).toBeCloseTo(2);

  player.dispose();
  expect(door.position.x).toBeCloseTo(0);
  expect(uncacheRoot).toHaveBeenCalledTimes(1);
  expect(uncacheRoot).toHaveBeenCalledWith(root);

  // Subsequent play, apply, and dispose calls are ignored.
  player.play("open", 40);
  player.apply(70);
  expect(door.position.x).toBeCloseTo(0);
  player.dispose();
  expect(uncacheRoot).toHaveBeenCalledTimes(1);
});
