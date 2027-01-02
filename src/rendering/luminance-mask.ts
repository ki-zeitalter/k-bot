import { CanvasTexture, type Texture } from "three";

type DrawableImage = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

function asDrawableImage(source: unknown): DrawableImage | null {
  if (
    source instanceof ImageBitmap ||
    source instanceof HTMLImageElement ||
    source instanceof HTMLCanvasElement
  ) {
    return source.width > 0 && source.height > 0 ? source : null;
  }
  return null;
}

function toLuminancePixels(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const maxChannel = Math.max(
      data[i] ?? 0,
      data[i + 1] ?? 0,
      data[i + 2] ?? 0,
    );
    data[i] = maxChannel;
    data[i + 1] = maxChannel;
    data[i + 2] = maxChannel;
  }
}

/**
 * Converts a colored emissive map (e.g. cyan/amber pixels on black) into a white-on-black mask
 * so that `material.emissive` can tint those glowing areas to any color without multiplying to black.
 */
export function buildLuminanceMask(texture: Texture): CanvasTexture | null {
  const image = asDrawableImage(texture.image);
  if (!image) return null;

  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  try {
    ctx.drawImage(image, 0, 0);
  } catch {
    return null;
  }

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  toLuminancePixels(imageData.data);
  ctx.putImageData(imageData, 0, 0);

  const mask = new CanvasTexture(canvas);
  mask.flipY = texture.flipY;
  mask.wrapS = texture.wrapS;
  mask.wrapT = texture.wrapT;
  mask.repeat.copy(texture.repeat);
  mask.offset.copy(texture.offset);
  mask.rotation = texture.rotation;
  mask.center.copy(texture.center);
  mask.colorSpace = texture.colorSpace;
  mask.needsUpdate = true;
  return mask;
}
