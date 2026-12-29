// Combines the clips of several files into one model.
import {
  type Accessor,
  type Animation,
  type Document,
  type Node,
} from "@gltf-transform/core";
import { Vector3 } from "three";
import type { CLIP_NAMES } from "./model-check.ts";
import { readModel } from "./model-files.ts";

export type ClipName = (typeof CLIP_NAMES)[number];

/** `source` is a file, or a file and the name of a clip in it: `moves.glb#Running`. */
type ClipSource = { name: ClipName; source: string };

/** Part of the longest bone by which bones of the same skeleton may differ. */
const BONE_TOLERANCE = 0.005;

const listJoints = (model: Document) =>
  model
    .getRoot()
    .listSkins()
    .flatMap((skin) => skin.listJoints());

/** By name. If another node has the name of a joint, the joint counts. */
function listBones(model: Document): Map<string, Node> {
  const nodes = [...model.getRoot().listNodes(), ...listJoints(model)];
  return new Map(nodes.map((node) => [node.getName(), node]));
}

/** From the joint before it. */
const offsetOf = (bone: Node) => new Vector3().fromArray(bone.getTranslation());

/**
 * Clips move bones by name, so they would also play on a skeleton that they do not fit. All
 * characters from one rigger have the same names, but bones of their own lengths.
 */
function checkSkeleton(file: string, clip: Animation, model: Document) {
  const bones = listBones(model);
  const joints = new Set(listJoints(model).map((joint) => joint.getName()));
  const targets = new Set(
    clip.listChannels().flatMap((channel) => channel.getTargetNode() ?? []),
  );
  const pairs = [...targets].map((target) => {
    const bone = bones.get(target.getName());
    if (!bone)
      throw new Error(
        `${file} has another skeleton: the model has no "${target.getName()}"`,
      );
    const difference = offsetOf(bone).distanceTo(offsetOf(target));
    return { bone, target, difference };
  });
  // Where the first joint is depends on the pose in which the file was saved.
  const inner = pairs.filter(({ target }) =>
    joints.has(target.getParentNode()?.getName() ?? ""),
  );
  const longest = Math.max(...inner.map(({ bone }) => offsetOf(bone).length()));
  const other = inner.find(
    ({ difference }) => difference > longest * BONE_TOLERANCE,
  );
  if (other)
    throw new Error(
      `${file} has another skeleton: "${other.bone.getName()}" is in another place`,
    );
}

function findClip(file: string, model: Document, name?: string): Animation {
  const clips = model.getRoot().listAnimations();
  const names = clips.map((clip) => `${file}#${clip.getName()}`).join(", ");
  const [first] = clips;
  if (!first) throw new Error(`${file} has no clips`);
  if (name === undefined) {
    if (clips.length > 1)
      throw new Error(`${file} has several clips, choose one of: ${names}`);
    return first;
  }
  const found = clips.find((clip) => clip.getName() === name);
  if (!found)
    throw new Error(`${file} has no clip "${name}", but it has: ${names}`);
  return found;
}

function addClip(
  model: Document,
  name: ClipName,
  clip: Animation,
  bones: Map<string, Node>,
) {
  const buffer = model.getRoot().listBuffers()[0] ?? model.createBuffer();
  const copy = (accessor: Accessor | null) =>
    accessor &&
    model
      .createAccessor()
      .setType(accessor.getType())
      .setArray(accessor.getArray()?.slice() ?? null)
      .setNormalized(accessor.getNormalized())
      .setBuffer(buffer);

  const added = model.createAnimation(name);
  for (const channel of clip.listChannels()) {
    const path = channel.getTargetPath();
    const bone = bones.get(channel.getTargetNode()?.getName() ?? "");
    const source = channel.getSampler();
    if (!path || !bone || !source) continue;
    const sampler = model
      .createAnimationSampler()
      .setInterpolation(source.getInterpolation())
      .setInput(copy(source.getInput()))
      .setOutput(copy(source.getOutput()));
    added
      .addSampler(sampler)
      .addChannel(
        model
          .createAnimationChannel()
          .setTargetNode(bone)
          .setTargetPath(path)
          .setSampler(sampler),
      );
  }
}

/**
 * Replaces clips of the model that have the same name. Returns where the clips came from, all with
 * the name they had there.
 */
export async function addClips(
  model: Document,
  clips: ClipSource[],
): Promise<string[]> {
  const bones = listBones(model);
  const used: string[] = [];
  for (const { name, source } of clips) {
    const [file = "", ...rest] = source.split("#");
    const clipName = rest.length > 0 ? rest.join("#") : undefined;
    const clip = findClip(file, await readModel(file), clipName);
    checkSkeleton(file, clip, model);
    for (const old of model.getRoot().listAnimations())
      if (old.getName() === name) old.dispose();
    addClip(model, name, clip, bones);
    used.push(`${file}#${clip.getName()}`);
  }
  return used;
}

/** Returns the names of the removed clips. */
export function removeOtherClips(
  model: Document,
  allowed: readonly string[],
): string[] {
  const others = model
    .getRoot()
    .listAnimations()
    .filter((clip) => !allowed.includes(clip.getName()));
  for (const clip of others) clip.dispose();
  return others.map((clip) => clip.getName());
}
