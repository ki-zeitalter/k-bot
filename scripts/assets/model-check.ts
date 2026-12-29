// Whether the game can use a model.
import type { Document } from "@gltf-transform/core";
import { Vector3 } from "three";
import type { Limit } from "./exceptions.ts";
import { readFinishedModel } from "./model-files.ts";
import {
  countTriangles,
  isRigged,
  listPrimitives,
  measure,
} from "./model-geometry.ts";

export const CLIP_NAMES = ["idle", "walk", "run"] as const;
export type ClipName = (typeof CLIP_NAMES)[number];
export const MAX_TEXTURE_SIZE = 1024;
export const MAX_TRIANGLES = 15_000;
/** Worth a warning for a model without a skeleton. */
export const MANY_TRIANGLES = 5000;

/** In metres. */
const ORIGIN_TOLERANCE = 0.01;

export type ModelReport = {
  problems: string[];
  /** Problems that an exception can lift. */
  limits: Partial<Record<Limit, string[]>>;
  warnings: string[];
};

function findClipProblems(model: Document): string[] {
  const names = model
    .getRoot()
    .listAnimations()
    .map((clip) => clip.getName());
  const allowed: readonly string[] = CLIP_NAMES;
  return names.flatMap((name, index) => {
    if (!allowed.includes(name))
      return [`the clip "${name}" must be named ${CLIP_NAMES.join(", ")}`];
    return names.indexOf(name) < index
      ? [`has more than one clip "${name}"`]
      : [];
  });
}

/** The game ignores further joints, so the model would tear. */
function findJointProblems(model: Document): string[] {
  return listPrimitives(model).some((primitive) =>
    primitive.getAttribute("JOINTS_1"),
  )
    ? ["more than 4 joints per vertex"]
    : [];
}

function findOriginProblems(model: Document): string[] {
  const box = measure(model);
  if (box.isEmpty()) return ["does not show anything"];
  const centre = box.getCenter(new Vector3());
  const distances = [centre.x, box.min.y, centre.z];
  if (distances.every((distance) => Math.abs(distance) <= ORIGIN_TOLERANCE))
    return [];
  const [x, y, z] = distances.map((distance) => distance.toFixed(2));
  return [
    `does not stand on the origin: the middle of its bottom is at x ${x}, y ${y}, z ${z}`,
  ];
}

function findTextureSizeProblems(model: Document): string[] {
  return model
    .getRoot()
    .listTextures()
    .map((texture) => texture.getSize() ?? [])
    .filter((size) => Math.max(...size) > MAX_TEXTURE_SIZE)
    .map(
      (size) =>
        `a texture has ${size.join(" × ")} pixels, more than ${MAX_TEXTURE_SIZE}`,
    );
}

/** Each text is about the file, without naming it. */
export async function checkModel(path: string): Promise<ModelReport> {
  let model: Document;
  try {
    model = await readFinishedModel(path);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      problems: [`does not load: ${reason}`],
      limits: {},
      warnings: [],
    };
  }
  const triangles = countTriangles(model);
  return {
    problems: [
      ...findClipProblems(model),
      ...findJointProblems(model),
      ...findOriginProblems(model),
    ],
    limits: {
      triangles:
        triangles > MAX_TRIANGLES
          ? [`${triangles} triangles, more than ${MAX_TRIANGLES}`]
          : [],
      "texture size": findTextureSizeProblems(model),
    },
    warnings:
      !isRigged(model) && triangles > MANY_TRIANGLES
        ? [
            `${triangles} triangles, many for a model without a skeleton (more than ${MANY_TRIANGLES})`,
          ]
        : [],
  };
}
