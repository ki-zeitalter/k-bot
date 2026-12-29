// Turns a raw model, whether generated, handmade or third-party, into a file for the game:
//
//   node scripts/assets/prepare.ts <raw model> <prepared.glb> [options]
//
// docs/assets.md explains the options.
import { statSync } from "node:fs";
import { parseArgs } from "node:util";
import type { Document } from "@gltf-transform/core";
import {
  dedup,
  meshopt,
  prune,
  resample,
  simplify,
  sortPrimitiveWeights,
  textureCompress,
  weld,
} from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import { Vector3 } from "three";
import {
  parseFiles,
  parseNumber,
  runCommand,
  saveModel,
  UsageError,
} from "./command.ts";
import {
  CLIP_NAMES,
  MANY_TRIANGLES,
  MAX_TEXTURE_SIZE,
  MAX_TRIANGLES,
} from "./model-check.ts";
import { addClips, removeOtherClips } from "./model-clips.ts";
import { readModel } from "./model-files.ts";
import { countTriangles, measure, sceneOf } from "./model-geometry.ts";
import { moveBy, scaleBy, transformModel, turnBy } from "./model-transform.ts";

const USAGE = `npm run assets:prepare -- <raw model> <prepared.glb> [--turn=<degrees>] [--height=<metres>] [--triangles=<budget>] ${CLIP_NAMES.map((name) => `[--${name}=<file>[#<clip>]]`).join(" ")}`;

/** Of the WebP textures, from 1 to 100. */
const TEXTURE_QUALITY = 85;

function parsePositive(option: string, value?: string): number | undefined {
  if (value === undefined) return undefined;
  const number = parseNumber(option, value);
  if (number <= 0) throw new UsageError(`--${option} must be more than 0`);
  return number;
}

/** What the game does not show, such as other scenes and cameras, would only make the file larger. */
function removeUnshown(model: Document) {
  const root = model.getRoot();
  const shown = sceneOf(model);
  for (const scene of root.listScenes()) if (scene !== shown) scene.dispose();
  for (const camera of root.listCameras()) camera.dispose();
}

function limitJoints(model: Document) {
  for (const mesh of model.getRoot().listMeshes())
    for (const primitive of mesh.listPrimitives())
      if (primitive.getAttribute("JOINTS_1"))
        sortPrimitiveWeights(primitive, 4);
}

async function simplifyTo(budget: number, model: Document) {
  const before = countTriangles(model);
  if (before <= budget) return;
  // The simplifier removes first what shows least. The budget decides where it stops, not the error.
  await model.transform(
    weld(),
    simplify({
      simplifier: MeshoptSimplifier,
      ratio: budget / before,
      error: 1,
    }),
  );
  const after = countTriangles(model);
  if (after > budget)
    throw new Error(
      `The model could only be simplified from ${before} to ${after} triangles, not to ${budget}.`,
    );
}

/** Turns and scales the model, and puts the middle of its bottom on the origin. */
function placeModel(model: Document, degrees: number, height?: number) {
  transformModel(model, turnBy(degrees));
  if (height !== undefined) {
    const { y } = measure(model).getSize(new Vector3());
    if (y === 0) throw new Error("A flat model cannot get a height.");
    transformModel(model, scaleBy(height / y));
  }
  const box = measure(model);
  const { x, z } = box.getCenter(new Vector3());
  transformModel(model, moveBy(new Vector3(-x, -box.min.y, -z)));
}

function describeModel(path: string, model: Document): string {
  const size = measure(model).getSize(new Vector3()).toArray();
  const root = model.getRoot();
  const clips = root.listAnimations().map((clip) => clip.getName());
  const textures = root
    .listTextures()
    .map((texture) => texture.getSize()?.join(" × "));
  return [
    `${path} written:`,
    `- Width, height and length: ${size.map((metres) => metres.toFixed(2)).join(" × ")} m`,
    `- Triangles: ${countTriangles(model)}`,
    `- Textures: ${textures.join(", ") || "none"}`,
    `- Clips: ${clips.join(", ") || "none"}`,
    `- File size: ${Math.ceil(statSync(path).size / 1024)} KB`,
  ].join("\n");
}

await runCommand(USAGE, async () => {
  const text = { type: "string" } as const;
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      turn: text,
      height: text,
      triangles: text,
      idle: text,
      walk: text,
      run: text,
    },
  });
  const { input, output } = parseFiles(positionals);
  const degrees = parseNumber("turn", values.turn ?? "0");
  const height = parsePositive("height", values.height);
  const triangles = parsePositive("triangles", values.triangles);

  const model = await readModel(input);
  removeUnshown(model);
  if (measure(model).isEmpty()) throw new Error(`${input} shows nothing`);
  const used = await addClips(
    model,
    CLIP_NAMES.flatMap((name) => {
      const source = values[name];
      return source === undefined ? [] : [{ name, source }];
    }),
  );
  for (const name of removeOtherClips(model, CLIP_NAMES))
    if (!used.includes(`${input}#${name}`))
      console.log(`Left out the clip "${name}" of ${input}`);
  limitJoints(model);
  const isRigged = model.getRoot().listSkins().length > 0;
  await simplifyTo(
    triangles ?? (isRigged ? MAX_TRIANGLES : MANY_TRIANGLES),
    model,
  );
  placeModel(model, degrees, height);
  await model.transform(
    dedup(),
    resample(),
    // Empty nodes may be joints, or mark where something belongs.
    prune({ keepLeaves: true }),
    textureCompress({
      encoder: sharp,
      targetFormat: "webp",
      resize: [MAX_TEXTURE_SIZE, MAX_TEXTURE_SIZE],
      quality: TEXTURE_QUALITY,
    }),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );
  await saveModel(output, model);
  console.log(describeModel(output, model));
});
