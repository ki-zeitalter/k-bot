// Small models made by calculation, as input for the asset commands.
import { readFileSync } from "node:fs";
import { Document, NodeIO, type Node } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import sharp from "sharp";
import { Matrix4 } from "three";

type Point = [number, number, number];

/** Two triangles per cell of a grid. `at` places its points, for `u` and `v` from 0 to 1. */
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

function separateTriangles({ positions, uvs, indices }: Surface): Surface {
  return {
    positions: indices.flatMap((index) =>
      positions.slice(index * 3, index * 3 + 3),
    ),
    uvs: indices.flatMap((index) => uvs.slice(index * 2, index * 2 + 2)),
    indices: indices.map((_, position) => position),
  };
}

/** Another one for each triangle, so that no two triangles can share a vertex. */
function createNormals(triangles: number): Float32Array<ArrayBuffer> {
  const normals = Array.from({ length: triangles }, (_, index) => {
    const normal = [Math.sin(index), Math.cos(index), 0];
    return [normal, normal, normal].flat();
  });
  return new Float32Array(normals.flat());
}

export type ModelOptions = {
  /** There are `8 * cells ** 2` triangles. */
  cells?: number;
  offset?: Point;
  /** Width and height of a square texture. */
  texture?: number;
  /** Paints the texture with upright stripes of these colours, equally wide, instead of noise. */
  stripes?: string[];
  /** As some programs export it: a glow map without any light. */
  blackGlow?: boolean;
  /** With a skeleton of two joints and these clips. */
  clips?: string[];
  rigged?: boolean;
  /** From the lower joint to the upper one. */
  bone?: number;
  jointNames?: [string, string];
  /** Sets of four joints per vertex. */
  jointSets?: number;
  /** Tangents, as generators deliver them. */
  tangents?: boolean;
  /** One of the tangents has no length, as riggers deliver them. */
  emptyTangent?: boolean;
  /** With a normal map, without which tangents are unused. */
  normalMap?: boolean;
  /** Hard edges: each triangle has a normal of its own. */
  flat?: boolean;
  /** Changes the JPEG image of the texture. */
  damage?: (image: Buffer) => Buffer;
  /** What the file says about the image. */
  imageType?: string;
  /** Turns the node that has the mesh, in degrees around +Y. */
  nodeTurn?: number;
};

/** Noise, because a texture of one colour would be replaced by the colour. */
const createNoise = (size: number) =>
  sharp({
    create: {
      width: size,
      height: size,
      channels: 3,
      background: "grey",
      noise: { type: "gaussian", mean: 128, sigma: 40 },
    },
  });

/** Upright stripes, equally wide, from left to right. */
export function createStripes(size: number, colours: string[]) {
  const width = size / colours.length;
  const stripes = colours.map(
    (colour, index) =>
      `<rect x="${index * width}" width="${width}" height="${size}" fill="${colour}"/>`,
  );
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${stripes.join("")}</svg>`,
    ),
  );
}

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
const CLIP_ANGLES = [0.5, 1, 1.5];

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
  const surface = wedge(cells, offset);
  const { positions, uvs, indices } = options.flat
    ? separateTriangles(surface)
    : surface;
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
  if (options.flat)
    primitive.setAttribute(
      "NORMAL",
      accessor("VEC3", createNormals(indices.length / 3)),
    );
  if (options.tangents) {
    const tangents = Array.from({ length: count }, () => [1, 0, 0, 1]);
    if (options.emptyTangent) tangents[0] = [0, 0, 0, 1];
    primitive.setAttribute(
      "TANGENT",
      accessor("VEC4", new Float32Array(tangents.flat())),
    );
  }
  if (options.normalMap)
    material.setNormalTexture(
      document
        .createTexture("Bumps")
        .setImage(new Uint8Array(await createNoise(8).png().toBuffer()))
        .setMimeType("image/png"),
    );
  if (options.texture) {
    const size = options.texture;
    const image = await (
      options.stripes ? createStripes(size, options.stripes) : createNoise(size)
    )
      .jpeg({ quality: options.stripes ? 90 : 40 })
      .toBuffer();
    material.setBaseColorTexture(
      document
        .createTexture("Paint")
        .setImage(new Uint8Array(options.damage?.(image) ?? image))
        .setMimeType(options.imageType ?? "image/jpeg"),
    );
  }

  if (options.blackGlow) {
    const black = await createStripes(8, ["black"]).png().toBuffer();
    material
      .setEmissiveFactor([1, 1, 1])
      .setEmissiveTexture(
        document
          .createTexture("Black")
          .setImage(new Uint8Array(black))
          .setMimeType("image/png"),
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

/** The description in a GLB file, and where the data after it starts. */
function parseDescription(file: Buffer) {
  const end = 20 + file.readUInt32LE(12);
  const description: Record<string, any> = JSON.parse(
    file.toString("utf8", 20, end),
  );
  return { description, end };
}

export const readDescription = (path: string) =>
  parseDescription(readFileSync(path)).description;

/** Changes the description in a GLB file, and leaves the data after it as it is. */
export function editDescription(
  model: Uint8Array,
  edit: (description: Record<string, any>) => void,
): Uint8Array {
  const file = Buffer.from(model);
  const { description, end } = parseDescription(file);
  edit(description);
  const text = Buffer.from(JSON.stringify(description));
  const padded = Buffer.concat([text, Buffer.alloc(-text.length & 3, " ")]);
  const header = Buffer.from(file.subarray(0, 20));
  header.writeUInt32LE(file.length - end + 20 + padded.length, 8);
  header.writeUInt32LE(padded.length, 12);
  return new Uint8Array(Buffer.concat([header, padded, file.subarray(end)]));
}
