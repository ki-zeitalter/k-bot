// Makes the lights of a model glow: its visors, windows and lamps, which generators only paint.
import type { Document, Material, Texture } from "@gltf-transform/core";
import { KHRMaterialsEmissiveStrength } from "@gltf-transform/extensions";
import sharp from "sharp";
import { listShownMaterials } from "./model-geometry.ts";

/** From one hue to another, in degrees */
export type Hues = readonly [from: number, to: number];

/** What counts as a light */
export type Thresholds = {
  cyan: Hues;
  amber: Hues;
  /** The lowest one, in percent */
  saturation: number;
  /** The lowest one, in percent */
  brightness: number;
};

/** Those that the caller set. The others have their default. */
export type ChosenThresholds = {
  [Name in keyof Thresholds]: Thresholds[Name] | undefined;
};

/** Chosen by eye on the textures of thirteen generated models */
const DEFAULTS: Thresholds = {
  cyan: [160, 200],
  // Rust-orange paint has hues of 10 to 25, and the middle of an amber light may be yellow.
  amber: [25, 65],
  saturation: 35,
  brightness: 70,
};

/** Times as bright as the texture. The game's bloom only shows what is brighter than white. */
const STRENGTH = 2.5;

type Colour = { hue: number; saturation: number; brightness: number };

/** From the red, green and blue of a pixel, each from 0 to 255 */
function toColour(red: number, green: number, blue: number): Colour {
  const highest = Math.max(red, green, blue);
  const range = highest - Math.min(red, green, blue);
  const brightness = (highest / 255) * 100;
  if (range === 0) return { hue: 0, saturation: 0, brightness };
  const sector =
    highest === red
      ? (green - blue) / range
      : highest === green
        ? (blue - red) / range + 2
        : (red - green) / range + 4;
  return {
    hue: (sector * 60 + 360) % 360,
    saturation: (range / highest) * 100,
    brightness,
  };
}

const isWithin = ([from, to]: Hues, hue: number) => hue >= from && hue <= to;

type Light = "cyan" | "amber";

function lightOf(
  { hue, saturation, brightness }: Colour,
  { cyan, amber, ...lowest }: Thresholds,
): Light | undefined {
  if (saturation < lowest.saturation || brightness < lowest.brightness)
    return undefined;
  if (isWithin(cyan, hue)) return "cyan";
  return isWithin(amber, hue) ? "amber" : undefined;
}

/** Whether at least two of the eight pixels around it are lights, too. Others are noise. */
function isInArea(
  lights: (Light | undefined)[],
  width: number,
  pixel: number,
): boolean {
  const column = pixel % width;
  let neighbours = 0;
  for (const row of [-width, 0, width])
    for (const side of [-1, 0, 1]) {
      const isOutside = column + side < 0 || column + side >= width;
      if ((row === 0 && side === 0) || isOutside) continue;
      if (lights[pixel + row + side]) neighbours++;
    }
  return neighbours >= 2;
}

/** Red, green and blue of each pixel, whatever the image contains */
const readPixels = (texture: Texture) =>
  sharp(texture.getImage() ?? undefined)
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

/** The lights of a colour texture on black, and how many pixels they have. */
async function findLights(texture: Texture, thresholds: Thresholds) {
  const { data, info } = await readPixels(texture);
  const { width, height } = info;
  const lights = Array.from({ length: width * height }, (_, pixel) => {
    const start = pixel * 3;
    const [red = 0, green = 0, blue = 0] = data.subarray(start, start + 3);
    return lightOf(toColour(red, green, blue), thresholds);
  });
  const pixels = { cyan: 0, amber: 0 };
  lights.forEach((light, pixel) => {
    if (light && isInArea(lights, width, pixel)) pixels[light]++;
    else data.fill(0, pixel * 3, pixel * 3 + 3);
  });
  const image = await sharp(data, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
  return { image, pixels };
}

function setGlow(model: Document, material: Material, image: Uint8Array) {
  const strength = model
    .createExtension(KHRMaterialsEmissiveStrength)
    .createEmissiveStrength()
    .setEmissiveStrength(STRENGTH);
  material
    .setEmissiveTexture(
      model
        .createTexture("Glow")
        .setImage(new Uint8Array(image))
        .setMimeType("image/png"),
    )
    .setEmissiveFactor([1, 1, 1])
    .setExtension("KHR_materials_emissive_strength", strength);
  // It lies on the model as the colours do.
  const placement = material.getBaseColorTextureInfo();
  if (placement) material.getEmissiveTextureInfo()?.copy(placement);
}

async function hasOwnGlow(material: Material): Promise<boolean> {
  if (material.getEmissiveFactor().every((part) => part === 0)) return false;
  const texture = material.getEmissiveTexture();
  if (!texture) return true;
  // Some programs export a black map, which does not glow.
  const { data } = await readPixels(texture);
  return data.some((value) => value > 0);
}

/** Lets the lights in the colour textures glow. Returns what it found, for the report. */
export async function addGlow(
  model: Document,
  chosen: ChosenThresholds,
): Promise<string> {
  const thresholds: Thresholds = {
    cyan: chosen.cyan ?? DEFAULTS.cyan,
    amber: chosen.amber ?? DEFAULTS.amber,
    saturation: chosen.saturation ?? DEFAULTS.saturation,
    brightness: chosen.brightness ?? DEFAULTS.brightness,
  };
  let keepsOwn = false;
  const total = { cyan: 0, amber: 0 };
  for (const material of listShownMaterials(model)) {
    if (await hasOwnGlow(material)) {
      keepsOwn = true;
      continue;
    }
    const texture = material.getBaseColorTexture();
    if (!texture) continue;
    const { image, pixels } = await findLights(texture, thresholds);
    if (pixels.cyan + pixels.amber === 0) continue;
    setGlow(model, material, image);
    total.cyan += pixels.cyan;
    total.amber += pixels.amber;
  }
  if (total.cyan + total.amber > 0)
    return `${total.cyan} cyan and ${total.amber} amber pixels`;
  if (!keepsOwn) return "none";
  if (Object.values(chosen).some((threshold) => threshold !== undefined))
    throw new Error(
      "The model already glows, so the thresholds change nothing. Prepare the raw model instead, or use --glow-map.",
    );
  return "the model's own";
}

/** Uses a map painted by hand, in the layout of the colour texture. */
export async function addPaintedGlow(model: Document, path: string) {
  const [material, ...others] = listShownMaterials(model);
  if (!material || others.length > 0)
    throw new Error(
      `A glow map is for a model with one material, but this one has ${material ? others.length + 1 : 0} materials.`,
    );
  let image: Uint8Array;
  try {
    image = await sharp(path).flatten({ background: "black" }).png().toBuffer();
  } catch (error) {
    throw new Error(`${path} is missing or not an image`, { cause: error });
  }
  setGlow(model, material, image);
}
