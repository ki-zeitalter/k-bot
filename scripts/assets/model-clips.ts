// Combines the clips of several files into one model.
import { resolve } from "node:path";
import {
  type Accessor,
  type Animation,
  type Document,
  type Node,
} from "@gltf-transform/core";
import { Vector3 } from "three";
import { CLIP_NAMES, type ClipName } from "./model-check.ts";
import { readModel } from "./model-files.ts";

/** `source` is a file, or a file and the name of a clip in it: `moves.glb#Running`. */
type ClipSource = { name: ClipName; source: string };

/** Part of the longest bone by which bones of the same skeleton may differ. */
const BONE_TOLERANCE = 0.005;

const listJoints = (model: Document) =>
  model
    .getRoot()
    .listSkins()
    .flatMap((skin) => skin.listJoints());

/** Without duplicates, because several skins may share a joint. */
const findNamed = (nodes: Node[], name: string) =>
  new Set(nodes.filter((node) => node.getName() === name));

type FindBone = (target: Node) => Node;

/** By name, which is all that files of the same skeleton have in common. */
function boneFinder(file: string, model: Document): FindBone {
  return (target) => {
    const name = target.getName();
    // If another node has the name of a joint, the joint counts.
    const joints = findNamed(listJoints(model), name);
    const [bone, ...others] =
      joints.size > 0 ? joints : findNamed(model.getRoot().listNodes(), name);
    if (!bone)
      throw new Error(
        `${file} has another skeleton: the model has no "${name}"`,
      );
    if (others.length > 0)
      throw new Error(
        `${file} does not fit for sure: the model has several nodes named "${name}"`,
      );
    return bone;
  };
}

/** From the joint before it. */
const offsetOf = (bone: Node) => new Vector3().fromArray(bone.getTranslation());

/**
 * Clips move bones by name, so they would also play on a skeleton that they do not fit. All
 * characters from one rigger have the same names, but bones of their own lengths.
 */
function checkSkeleton(
  file: string,
  clip: Animation,
  model: Document,
  findBone: FindBone,
) {
  const joints = new Set(listJoints(model));
  const targets = new Set(
    clip.listChannels().flatMap((channel) => channel.getTargetNode() ?? []),
  );
  const pairs = [...targets].map((target) => {
    const bone = findBone(target);
    const difference = offsetOf(bone).distanceTo(offsetOf(target));
    return { bone, difference };
  });
  // Where the first joint is depends on the pose in which the file was saved.
  const inner = pairs.filter(({ bone }) => {
    const parent = bone.getParentNode();
    return parent && joints.has(parent);
  });
  const longest = Math.max(...inner.map(({ bone }) => offsetOf(bone).length()));
  const other = inner.find(
    ({ difference }) => difference > longest * BONE_TOLERANCE,
  );
  if (other)
    throw new Error(
      `${file} has another skeleton: "${other.bone.getName()}" is in another place`,
    );
}

export function parseSource(source: string): {
  file: string;
  clipName?: string;
} {
  const [file = "", ...rest] = source.split("#");
  return rest.length > 0 ? { file, clipName: rest.join("#") } : { file };
}

function findClip(file: string, clips: Animation[], name?: string): Animation {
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
  findBone: FindBone,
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
    const target = channel.getTargetNode();
    const source = channel.getSampler();
    if (!path || !target || !source) continue;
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
          .setTargetNode(findBone(target))
          .setTargetPath(path)
          .setSampler(sampler),
      );
  }
}

/**
 * Gives the model, read from `modelFile`, the clips from these sources. Of its own clips, it keeps
 * those that already have one of the names. Returns the names of the clips that it leaves out.
 */
export async function combineClips(
  model: Document,
  modelFile: string,
  sources: ClipSource[],
): Promise<string[]> {
  const own = model.getRoot().listAnimations();
  const used = new Set<Animation>();
  for (const { name, source } of sources) {
    const { file, clipName } = parseSource(source);
    if (resolve(file) === resolve(modelFile)) {
      const clip = findClip(file, own, clipName);
      used.add(clip);
      addClip(model, name, clip, (target) => target);
    } else {
      const other = await readModel(file);
      const clip = findClip(file, other.getRoot().listAnimations(), clipName);
      const findBone = boneFinder(file, model);
      checkSkeleton(file, clip, model, findBone);
      addClip(model, name, clip, findBone);
    }
  }

  const taken = new Set<string>(sources.map(({ name }) => name));
  const allowed: readonly string[] = CLIP_NAMES;
  const leftOut: string[] = [];
  for (const clip of own) {
    const name = clip.getName();
    if (allowed.includes(name) && !taken.has(name)) {
      taken.add(name);
      continue;
    }
    if (!used.has(clip)) leftOut.push(name);
    clip.dispose();
  }
  return leftOut;
}
