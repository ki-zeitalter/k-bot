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

/** Chosen by eye on the textures of twelve generated models */
export const DEFAULT_THRESHOLDS: Thresholds = {
  cyan: [160, 200],
  // Rust-orange paint has hues of 10 to 25.
  amber: [25, 55],
  saturation: 35,
  brightness: 70,
};

/** Times as bright as the texture. The game's bloom only shows what is brighter than white. */
const STRENGTH = 2;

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

/** The lights of a colour texture on black, and how many pixels they have. */
async function findLights(texture: Texture, thresholds: Thresholds) {
  const { data, info } = await sharp(texture.getImage() ?? undefined)
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = { cyan: 0, amber: 0 };
  for (let start = 0; start < data.length; start += 3) {
    const [red = 0, green = 0, blue = 0] = data.subarray(start, start + 3);
    const { hue, saturation, brightness } = toColour(red, green, blue);
    const isBright =
      saturation >= thresholds.saturation &&
      brightness >= thresholds.brightness;
    if (isBright && isWithin(thresholds.cyan, hue)) pixels.cyan++;
    else if (isBright && isWithin(thresholds.amber, hue)) pixels.amber++;
    else data.fill(0, start, start + 3);
  }
  const { width, height } = info;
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

const hasOwnGlow = (material: Material) =>
  material.getEmissiveFactor().some((part) => part > 0);

/** Lets the lights in the colour textures glow. Returns what it found, for the report. */
export async function addGlow(
  model: Document,
  thresholds: Thresholds,
): Promise<string> {
  const total = { cyan: 0, amber: 0 };
  const materials = listShownMaterials(model);
  for (const material of materials) {
    const texture = material.getBaseColorTexture();
    if (!texture || hasOwnGlow(material)) continue;
    const { image, pixels } = await findLights(texture, thresholds);
    if (pixels.cyan + pixels.amber === 0) continue;
    setGlow(model, material, image);
    total.cyan += pixels.cyan;
    total.amber += pixels.amber;
  }
  if (total.cyan + total.amber > 0)
    return `${total.cyan} cyan and ${total.amber} amber pixels`;
  return materials.some(hasOwnGlow) ? "the model's own" : "none";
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
    image = await sharp(path).removeAlpha().png().toBuffer();
  } catch (error) {
    throw new Error(`${path} is missing or not an image`, { cause: error });
  }
  setGlow(model, material, image);
}
