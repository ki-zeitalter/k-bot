// Moves, turns and scales models.
import type { Document } from "@gltf-transform/core";
import {
  clearNodeTransform,
  dequantize,
  flatten,
  prune,
} from "@gltf-transform/functions";
import { MathUtils, Matrix4, type Vector3 } from "three";
import { sceneOf } from "./model-geometry.ts";

/** Around +Y. Seen from above, positive angles turn counterclockwise: from +Z to +X. */
export const turnBy = (degrees: number) =>
  new Matrix4().makeRotationY(MathUtils.degToRad(degrees));

export const scaleBy = (factor: number) =>
  new Matrix4().makeScale(factor, factor, factor);

export const moveBy = (distance: Vector3) =>
  new Matrix4().makeTranslation(distance);

/**
 * Puts a node above everything else. Therefore, vertices, skeletons and clips stay as they are,
 * and still fit each other.
 */
export function transformModel(model: Document, matrix: Matrix4) {
  const scene = sceneOf(model);
  if (!scene) return;
  const top = model.createNode("Placement").setMatrix(matrix.toArray());
  for (const node of scene.listChildren()) top.addChild(node);
  scene.addChild(top);
}

/**
 * Applies the transforms of all nodes to the vertices, for programs that ignore nodes. Only for
 * models without a skeleton and clips.
 */
export async function bakeTransforms(model: Document) {
  for (const mesh of model.getRoot().listMeshes())
    for (const primitive of mesh.listPrimitives())
      // glTF Transform 4.5.1 turns tangents wrongly. Without them, programs calculate their own.
      primitive.setAttribute("TANGENT", null);
  // Several nodes may show the same mesh, each with a transform of its own.
  for (const node of model.getRoot().listNodes())
    node.setMesh(node.getMesh()?.clone() ?? null);
  await model.transform(dequantize(), flatten());
  for (const node of model.getRoot().listNodes()) clearNodeTransform(node);
  await model.transform(
    prune({ keepAttributes: true, keepSolidTextures: true, keepExtras: true }),
  );
}
