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
  metalRough,
  prune,
  resample,
  simplify,
  sortPrimitiveWeights,
  textureCompress,
  uninstance,
  weld,
} from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import { Vector3 } from "three";
import {
  parseFiles,
  parseNumber,
  refuseToOverwrite,
  runCommand,
  UsageError,
} from "./command.ts";
import {
  CLIP_NAMES,
  MANY_TRIANGLES,
  MAX_TEXTURE_SIZE,
  MAX_TRIANGLES,
} from "./model-check.ts";
import { combineClips, parseSource } from "./model-clips.ts";
import { readModel, writeModel } from "./model-files.ts";
import {
  countTriangles,
  isRigged,
  listPrimitives,
  measure,
  sceneOf,
} from "./model-geometry.ts";
import {
  addGlow,
  addPaintedGlow,
  type ChosenThresholds,
  type Hues,
} from "./model-glow.ts";
import { moveBy, scaleBy, transformModel, turnBy } from "./model-transform.ts";

const USAGE = `npm run assets:prepare -- <raw model> <prepared.glb> [--turn=<degrees>] [--height=<metres>] [--triangles=<budget>] [--glow-cyan=<hue>-<hue>] [--glow-amber=<hue>-<hue>] [--glow-saturation=<percent>] [--glow-brightness=<percent>] [--glow-map=<image>] ${CLIP_NAMES.map((name) => `[--${name}=<file>[#<clip>]]`).join(" ")}`;

/** Of the WebP textures, from 1 to 100. */
const TEXTURE_QUALITY = 85;

function parsePositive(option: string, value?: string): number | undefined {
  if (value === undefined) return undefined;
  const number = parseNumber(option, value);
  if (number <= 0) throw new UsageError(`--${option} must be more than 0`);
  return number;
}

function parsePercent(option: string, value?: string): number | undefined {
  if (value === undefined) return undefined;
  const percent = parseNumber(option, value);
  if (percent < 0 || percent > 100)
    throw new UsageError(`--${option} must be from 0 to 100`);
  return percent;
}

function parseHues(option: string, value?: string): Hues | undefined {
  if (value === undefined) return undefined;
  const [, from, to] = /^(\d+)-(\d+)$/.exec(value)?.map(Number) ?? [];
  if (from === undefined || to === undefined || from > to || to > 360)
    throw new UsageError(
      `--${option} must be two hues from 0 to 360 such as 25-65, not "${value}"`,
    );
  return [from, to];
}

const parseThresholds = (
  values: Record<string, string | undefined>,
): ChosenThresholds => ({
  cyan: parseHues("glow-cyan", values["glow-cyan"]),
  amber: parseHues("glow-amber", values["glow-amber"]),
  saturation: parsePercent("glow-saturation", values["glow-saturation"]),
  brightness: parsePercent("glow-brightness", values["glow-brightness"]),
});

/** What the game does not show, such as other scenes and cameras, would only make the file larger. */
function removeUnshown(model: Document) {
  const root = model.getRoot();
  const shown = sceneOf(model);
  for (const scene of root.listScenes()) if (scene !== shown) scene.dispose();
  for (const camera of root.listCameras()) camera.dispose();
}

function limitJoints(model: Document) {
  for (const primitive of listPrimitives(model))
    if (primitive.getAttribute("JOINTS_1")) sortPrimitiveWeights(primitive, 4);
}

/** Valid tangents have a length of 1, give or take what compression changes. */
const MIN_TANGENT_LENGTH = 0.5;

/**
 * Riggers deliver single tangents without a length. The shader makes an invalid pixel of each, and
 * the glow spreads it over the picture. Without tangents, three.js calculates its own.
 */
function dropBrokenTangents(model: Document) {
  for (const primitive of listPrimitives(model)) {
    const tangents = primitive.getAttribute("TANGENT");
    if (!tangents) continue;
    for (let vertex = 0; vertex < tangents.getCount(); vertex++) {
      const [x = 0, y = 0, z = 0] = tangents.getElement(vertex, []);
      // Not "<", so that NaN counts as broken, too.
      if (Math.hypot(x, y, z) >= MIN_TANGENT_LENGTH) continue;
      primitive.setAttribute("TANGENT", null);
      break;
    }
  }
}

/** Also merges vertices that differ in more than their position, as at hard edges. */
const permissiveSimplifier: Pick<
  typeof MeshoptSimplifier,
  "ready" | "simplify"
> = {
  ready: MeshoptSimplifier.ready,
  simplify: (indices, positions, stride, target, error, flags = []) =>
    MeshoptSimplifier.simplify(indices, positions, stride, target, error, [
      ...flags,
      "Permissive",
    ]),
};

async function simplifyTo(budget: number, model: Document) {
  const before = countTriangles(model);
  // The second one makes hard edges less exact, so it only does what the first one cannot.
  for (const simplifier of [MeshoptSimplifier, permissiveSimplifier]) {
    const current = countTriangles(model);
    if (current <= budget) return;
    // What shows least goes first. The budget decides where it stops, not the error.
    await model.transform(
      weld(),
      simplify({ simplifier, ratio: budget / current, error: 1 }),
    );
  }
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

function describeModel(path: string, model: Document, glow: string): string {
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
    `- Glow map: ${glow}`,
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
      "glow-cyan": text,
      "glow-amber": text,
      "glow-saturation": text,
      "glow-brightness": text,
      "glow-map": text,
      idle: text,
      walk: text,
      run: text,
    },
  });
  const { input, output } = parseFiles(positionals, ".glb");
  const degrees = parseNumber("turn", values.turn ?? "0");
  const height = parsePositive("height", values.height);
  const triangles = parsePositive("triangles", values.triangles);
  const glowMap = values["glow-map"];
  const thresholds = parseThresholds(values);
  if (
    glowMap !== undefined &&
    Object.values(thresholds).some((threshold) => threshold !== undefined)
  )
    throw new UsageError(
      "--glow-map takes the place of the other --glow options",
    );

  const clips = CLIP_NAMES.flatMap((name) => {
    const source = values[name];
    return source === undefined ? [] : [{ name, source }];
  });
  refuseToOverwrite(output, [
    input,
    ...clips.map(({ source }) => parseSource(source).file),
  ]);

  const model = await readModel(input);
  removeUnshown(model);
  if (measure(model).isEmpty()) throw new Error(`${input} shows nothing`);
  for (const name of await combineClips(model, input, clips))
    console.log(`Left out the clip "${name}" of ${input}`);
  // The game or the check cannot handle these.
  await model.transform(uninstance(), metalRough());
  limitJoints(model);
  dropBrokenTangents(model);
  await simplifyTo(
    triangles ?? (isRigged(model) ? MAX_TRIANGLES : MANY_TRIANGLES),
    model,
  );
  placeModel(model, degrees, height);
  if (glowMap !== undefined) await addPaintedGlow(model, glowMap);
  const glow = glowMap ?? (await addGlow(model, thresholds));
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
  await writeModel(output, model);
  console.log(describeModel(output, model, glow));
});
