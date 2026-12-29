// Models as the game would load them, with the loader of three.js.
import { readFileSync } from "node:fs";
import {
  AnimationMixer,
  Box3,
  Mesh,
  Vector3,
  type AnimationClip,
  type Group,
} from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/** To the millimetre, because compression moves vertices by less than that. */
const round = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** The vertices of all meshes in the world, a skeleton in its current pose. */
function listVertices(scene: Group): Vector3[] {
  scene.updateMatrixWorld(true);
  const vertices: Vector3[] = [];
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const count = object.geometry.getAttribute("position").count;
    for (let vertex = 0; vertex < count; vertex++)
      vertices.push(
        object
          .getVertexPosition(vertex, new Vector3())
          .applyMatrix4(object.matrixWorld),
      );
  });
  return vertices;
}

export type LoadedModel = {
  scene: Group;
  animations: AnimationClip[];
  vertices: Vector3[];
  size: number[];
};

/** Only for models without textures, because Node cannot decode images as a browser does. */
export async function loadModel(path: string): Promise<LoadedModel> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { buffer, byteOffset, byteLength } = readFileSync(path);
  const file = buffer.slice(byteOffset, byteOffset + byteLength);
  const { scene, animations } = await loader.parseAsync(file, "");
  const vertices = listVertices(scene);
  const size = new Box3().setFromPoints(vertices).getSize(new Vector3());
  return { scene, animations, vertices, size: size.toArray().map(round) };
}

/** The vertices while a clip plays. */
export function pose(
  { scene, animations }: LoadedModel,
  clip: string,
  time: number,
): Vector3[] {
  const mixer = new AnimationMixer(scene);
  const found = animations.find(({ name }) => name === clip);
  if (!found) throw new Error(`There is no clip "${clip}"`);
  mixer.clipAction(found).play();
  mixer.setTime(time);
  const vertices = listVertices(scene);
  mixer.stopAllAction();
  return vertices;
}

/** Where the wedge points: the middle of its thinnest end along X or Z. */
export function findTip({ vertices }: LoadedModel): number[] {
  const ends = (["x", "z"] as const).flatMap((axis) =>
    [1, -1].map((side) => {
      const reach = Math.max(...vertices.map((vertex) => vertex[axis] * side));
      const end = new Box3().setFromPoints(
        vertices.filter((vertex) => vertex[axis] * side > reach - 0.001),
      );
      return {
        width: end.getSize(new Vector3()).length(),
        middle: end.getCenter(new Vector3()),
      };
    }),
  );
  const [tip] = ends.toSorted((a, b) => a.width - b.width);
  return tip ? tip.middle.toArray().map(round) : [];
}
