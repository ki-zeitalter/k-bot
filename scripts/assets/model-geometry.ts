// Measures models as the game shows them: with the transforms of their nodes and skeletons.
import {
  Primitive,
  type Document,
  type Material,
  type Mesh,
  type Node,
  type Scene,
} from "@gltf-transform/core";
import { getGLPrimitiveCount } from "@gltf-transform/functions";
import { Box3, Matrix4, Vector3, Vector4 } from "three";

const { TRIANGLES, TRIANGLE_STRIP, TRIANGLE_FAN } = Primitive.Mode;
const TRIANGLE_MODES = new Set([TRIANGLES, TRIANGLE_STRIP, TRIANGLE_FAN]);

/** The scene that the game shows. */
export function sceneOf(model: Document): Scene | undefined {
  const root = model.getRoot();
  return root.getDefaultScene() ?? root.listScenes()[0];
}

type ShownMesh = { node: Node; mesh: Mesh };

/** A mesh that several nodes show is listed for each of them. */
function listShownMeshes(model: Document): ShownMesh[] {
  const shown: ShownMesh[] = [];
  sceneOf(model)?.traverse((node) => {
    const mesh = node.getMesh();
    if (mesh) shown.push({ node, mesh });
  });
  return shown;
}

export const isRigged = (model: Document) =>
  model.getRoot().listSkins().length > 0;

export const listPrimitives = (model: Document) =>
  model
    .getRoot()
    .listMeshes()
    .flatMap((mesh) => mesh.listPrimitives());

export const listShownMaterials = (model: Document): Material[] => [
  ...new Set(
    listShownMeshes(model)
      .flatMap(({ mesh }) => mesh.listPrimitives())
      .flatMap((primitive) => primitive.getMaterial() ?? []),
  ),
];

export function countTriangles(model: Document): number {
  return listShownMeshes(model)
    .flatMap(({ mesh }) => mesh.listPrimitives())
    .filter((primitive) => TRIANGLE_MODES.has(primitive.getMode()))
    .reduce((sum, primitive) => sum + getGLPrimitiveCount(primitive), 0);
}

/** From the space of the mesh to the world, one matrix per joint. */
function jointMatricesOf(node: Node): Matrix4[] | undefined {
  const skin = node.getSkin();
  const inverses = skin?.getInverseBindMatrices();
  return skin?.listJoints().map((joint, index) => {
    const matrix = new Matrix4().fromArray(joint.getWorldMatrix());
    return inverses
      ? matrix.multiply(new Matrix4().fromArray(inverses.getElement(index, [])))
      : matrix;
  });
}

/** Returns how to get the position of a vertex in the world. */
function vertexReader({ node }: ShownMesh, primitive: Primitive) {
  const positions = primitive.getAttribute("POSITION");
  const joints = primitive.getAttribute("JOINTS_0");
  const weights = primitive.getAttribute("WEIGHTS_0");
  const nodeMatrix = new Matrix4().fromArray(node.getWorldMatrix());
  const jointMatrices = jointMatricesOf(node);

  return (vertex: number): Vector3 => {
    const position = new Vector3().fromArray(
      positions?.getElement(vertex, []) ?? [],
    );
    if (!jointMatrices || !joints || !weights)
      return position.applyMatrix4(nodeMatrix);
    // A skeleton takes the place of the node's own transform.
    const jointIndices = joints.getElement(vertex, []);
    const sum = new Vector4(0, 0, 0, 0);
    weights.getElement(vertex, []).forEach((weight, index) => {
      const matrix = jointMatrices[jointIndices[index] ?? 0];
      if (weight === 0 || !matrix) return;
      const moved = new Vector4(...position.toArray(), 1).applyMatrix4(matrix);
      sum.addScaledVector(moved, weight);
    });
    return new Vector3(sum.x, sum.y, sum.z).divideScalar(sum.w || 1);
  };
}

/** The space a model takes up in the world, a skeleton in its pose at rest. */
export function measure(model: Document): Box3 {
  const box = new Box3();
  for (const shown of listShownMeshes(model))
    for (const primitive of shown.mesh.listPrimitives()) {
      const count = primitive.getAttribute("POSITION")?.getCount() ?? 0;
      const read = vertexReader(shown, primitive);
      for (let vertex = 0; vertex < count; vertex++)
        box.expandByPoint(read(vertex));
    }
  return box;
}
