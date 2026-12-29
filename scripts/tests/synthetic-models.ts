// Small models made by calculation, as input for the asset commands.
import { Document, NodeIO, type Node } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import sharp from "sharp";
import { Matrix4 } from "three";

type Point = [number, number, number];

/** Two triangles per cell of a flat grid, spanned by `u` and `v` from `corner`. */
function addSide(
  { positions, uvs, indices }: Surface,
  cells: number,
  at: (u: number, v: number) => Point,
) {
  const start = positions.length / 3;
  for (let row = 0; row <= cells; row++)
    for (let column = 0; column <= cells; column++) {
      positions.push(...at(column / cells, row / cells));
      uvs.push(column / cells, row / cells);
    }
  for (let row = 0; row < cells; row++)
    for (let column = 0; column < cells; column++) {
      const a = start + row * (cells + 1) + column;
      const b = a + cells + 1;
      indices.push(a, a + 1, b + 1, a, b + 1, b);
    }
}

type Surface = { positions: number[]; uvs: number[]; indices: number[] };

/**
 * A wedge that points along +X: 2 long, 1 wide and 0.5 high at its back, a point at its front.
 * Its centre lies at `offset`. Has `8 * cells ** 2` triangles.
 */
function wedge(cells: number, offset: Point = [0, 0, 0]): Surface {
  const surface: Surface = { positions: [], uvs: [], indices: [] };
  /** `x` runs from 0 at the back to 1 at the point. */
  const at = (x: number, y: number, z: number): Point => [
    offset[0] + x * 2 - 1,
    offset[1] + (y * (1 - x)) / 2,
    offset[2] + z * (1 - x),
  ];
  addSide(surface, cells, (u, v) => at(u, 0.5, 0.5 - v));
  addSide(surface, cells, (u, v) => at(u, -0.5, v - 0.5));
  // Both rounded a little, so that simplifying has something to weigh.
  for (const side of [1, -1])
    addSide(surface, cells, (u, v) =>
      at(u, (v - 0.5) * side, 0.5 * side * (1 - 0.1 * Math.sin(u * 3))),
    );
  return surface;
}

export type ModelOptions = {
  /** There are `8 * cells ** 2` triangles. */
  cells?: number;
  offset?: Point;
  /** Width and height of a square texture. */
  texture?: number;
  /** With a skeleton of two joints and these clips. */
  clips?: string[];
  rigged?: boolean;
  /** Length of the upper bone. */
  bone?: number;
  jointNames?: [string, string];
  /** Sets of four joints per vertex. */
  jointSets?: number;
  /** Tangents, as generators deliver them. */
  tangents?: boolean;
  /** Turns the node that has the mesh, in degrees around +Y. */
  nodeTurn?: number;
};

/** Turns around +X, from upright to `angle` at the end of the first second. */
function addClip(document: Document, name: string, joint: Node, angle: number) {
  const buffer = document.getRoot().listBuffers()[0] ?? null;
  const sampler = document
    .createAnimationSampler()
    .setInput(
      document
        .createAccessor()
        .setArray(new Float32Array([0, 0.5, 1]))
        .setBuffer(buffer),
    )
    .setOutput(
      document
        .createAccessor()
        .setType("VEC4")
        .setArray(
          new Float32Array(
            [0, angle / 3, angle].flatMap((turn) => [
              Math.sin(turn / 2),
              0,
              0,
              Math.cos(turn / 2),
            ]),
          ),
        )
        .setBuffer(buffer),
    );
  document
    .createAnimation(name)
    .addSampler(sampler)
    .addChannel(
      document
        .createAnimationChannel()
        .setTargetNode(joint)
        .setTargetPath("rotation")
        .setSampler(sampler),
    );
}

/** Each clip bends the upper joint by another angle, in radians. */
export const CLIP_ANGLES = [0.5, 1, 1.5];

/** The wedge as a GLB file. It stands on the origin if `offset` is `[0, 0.25, 0]`. */
export async function createModel(options: ModelOptions = {}) {
  const {
    cells = 4,
    offset = [0, 0.25, 0],
    clips = [],
    rigged = clips.length > 0,
    bone = 0.25,
    jointNames = ["Hips", "Spine"],
    jointSets = 1,
  } = options;
  const document = new Document();
  const buffer = document.createBuffer();
  const { positions, uvs, indices } = wedge(cells, offset);
  const count = positions.length / 3;
  const accessor = (
    type: "SCALAR" | "VEC2" | "VEC3" | "VEC4" | "MAT4",
    array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
  ) =>
    document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const material = document.createMaterial("Paint");
  const primitive = document
    .createPrimitive()
    .setMaterial(material)
    .setIndices(accessor("SCALAR", new Uint16Array(indices)))
    .setAttribute("POSITION", accessor("VEC3", new Float32Array(positions)))
    .setAttribute("TEXCOORD_0", accessor("VEC2", new Float32Array(uvs)));
  if (options.tangents)
    primitive.setAttribute(
      "TANGENT",
      accessor("VEC4", new Float32Array(count * 4).fill(1)),
    );
  if (options.texture) {
    // Noise, because a texture of one colour would be replaced by the colour.
    const size = options.texture;
    const image = await sharp({
      create: {
        width: size,
        height: size,
        channels: 3,
        background: "grey",
        noise: { type: "gaussian", mean: 128, sigma: 40 },
      },
    })
      .jpeg({ quality: 40 })
      .toBuffer();
    material.setBaseColorTexture(
      document
        .createTexture("Paint")
        .setImage(new Uint8Array(image))
        .setMimeType("image/jpeg"),
    );
  }

  const mesh = document.createMesh("Wedge").addPrimitive(primitive);
  const turn = ((options.nodeTurn ?? 0) * Math.PI) / 360;
  const node = document
    .createNode("Wedge")
    .setMesh(mesh)
    .setRotation([0, Math.sin(turn), 0, Math.cos(turn)]);
  const scene = document.createScene().addChild(node);
  if (rigged) {
    const upper = document
      .createNode(jointNames[1])
      .setTranslation([0, bone, 0]);
    const lower = document.createNode(jointNames[0]).addChild(upper);
    // The unbound pose is the one at rest.
    const inverse = [
      new Matrix4(),
      new Matrix4().makeTranslation(0, -bone, 0),
    ].flatMap((matrix) => matrix.toArray());
    const skin = document
      .createSkin()
      .addJoint(lower)
      .addJoint(upper)
      .setInverseBindMatrices(accessor("MAT4", new Float32Array(inverse)));
    for (let set = 0; set < jointSets; set++) {
      const weights = new Float32Array(count * 4);
      const joints = new Uint16Array(count * 4);
      for (let vertex = 0; vertex < count; vertex++) {
        // The higher, the more it follows the upper joint.
        const height = (positions[vertex * 3 + 1] ?? 0) - offset[1] + 0.25;
        joints[vertex * 4 + 1] = 1;
        weights[vertex * 4] = (1 - height * 2) / jointSets;
        weights[vertex * 4 + 1] = (height * 2) / jointSets;
      }
      primitive
        .setAttribute(`JOINTS_${set}`, accessor("VEC4", joints))
        .setAttribute(`WEIGHTS_${set}`, accessor("VEC4", weights));
    }
    node.setSkin(skin);
    scene.addChild(lower);
    clips.forEach((name, index) =>
      addClip(document, name, upper, CLIP_ANGLES[index] ?? 1),
    );
  }
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).writeBinary(document);
}
