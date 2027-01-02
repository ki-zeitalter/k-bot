// Generates the three handmade Floor Type textures in `assets/` at no cost and prepares them as WebP.
//
//   node scripts/handmade-floor-textures.ts
//
// Writes raw PNGs to `assets-raw/` (ignored by Git) and encodes the prepared WebP textures via
// `scripts/assets/prepare-image.ts`.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import sharp from "sharp";

const SIZE = 512;
const CHANNELS = 3;

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** Deterministic PRNG (Mulberry32) so running this script reproduces identical textures. */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Deterministic smooth value noise on a periodic integer lattice. */
function createValueNoise(seed: number, gridSize: number) {
  const rand = createSeededRandom(seed);
  const grid = new Float64Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = rand();
  }
  return (x: number, y: number): number => {
    const gx = (x / SIZE) * gridSize;
    const gy = (y / SIZE) * gridSize;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const fx = gx - x0;
    const fy = gy - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const ix0 = ((x0 % gridSize) + gridSize) % gridSize;
    const iy0 = ((y0 % gridSize) + gridSize) % gridSize;
    const ix1 = (ix0 + 1) % gridSize;
    const iy1 = (iy0 + 1) % gridSize;

    const n00 = grid[iy0 * gridSize + ix0]!;
    const n10 = grid[iy0 * gridSize + ix1]!;
    const n01 = grid[iy1 * gridSize + ix0]!;
    const n11 = grid[iy1 * gridSize + ix1]!;
    const nx0 = n00 + (n10 - n00) * sx;
    const nx1 = n01 + (n11 - n01) * sx;
    return nx0 + (nx1 - nx0) * sy;
  };
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function blendColor(base: Rgb, overlay: Rgb, alpha: number): Rgb {
  const t = Math.max(0, Math.min(1, alpha));
  return {
    r: base.r + (overlay.r - base.r) * t,
    g: base.g + (overlay.g - base.g) * t,
    b: base.b + (overlay.b - base.b) * t,
  };
}

function setPixel(
  data: Uint8Array,
  x: number,
  y: number,
  { r, g, b }: Rgb,
): void {
  const offset = (y * SIZE + x) * CHANNELS;
  data[offset] = clampByte(r);
  data[offset + 1] = clampByte(g);
  data[offset + 2] = clampByte(b);
}

function addScratches(
  data: Uint8Array,
  seed: number,
  count: number,
  brightnessDelta: number,
): void {
  const rand = createSeededRandom(seed);
  for (let i = 0; i < count; i++) {
    let x = rand() * SIZE;
    let y = rand() * SIZE;
    const angle = rand() * Math.PI * 2;
    const length = 18 + rand() * 75;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const steps = Math.ceil(length);
    const strength = (0.4 + rand() * 0.6) * brightnessDelta;
    for (let s = 0; s < steps; s++) {
      const px = Math.round(x);
      const py = Math.round(y);
      if (px >= 4 && px < SIZE - 4 && py >= 4 && py < SIZE - 4) {
        const taper = Math.sin((s / steps) * Math.PI);
        const delta = strength * taper;
        const offset = (py * SIZE + px) * CHANNELS;
        data[offset] = clampByte((data[offset] ?? 0) + delta);
        data[offset + 1] = clampByte((data[offset + 1] ?? 0) + delta);
        data[offset + 2] = clampByte((data[offset + 2] ?? 0) + delta);
      }
      x += dx;
      y += dy;
    }
  }
}

const METAL_SEAM_Y = 344;
const METAL_RIVETS: readonly [number, number][] = [
  [34, 34],
  [SIZE - 35, 34],
  [34, METAL_SEAM_Y - 26],
  [SIZE - 35, METAL_SEAM_Y - 26],
  [34, METAL_SEAM_Y + 26],
  [SIZE - 35, METAL_SEAM_Y + 26],
  [34, SIZE - 35],
  [SIZE - 35, SIZE - 35],
];

const METAL_BASE: Rgb = { r: 96, g: 105, b: 115 };
const METAL_ACCESS: Rgb = { r: 87, g: 95, b: 105 };
const METAL_DARK_SEAM: Rgb = { r: 44, g: 50, b: 57 };
const METAL_EDGE_WEAR: Rgb = { r: 120, g: 128, b: 137 };
const METAL_RUST_ACCENT: Rgb = { r: 146, g: 88, b: 60 };
const METAL_RIVET_RING: Rgb = { r: 52, g: 58, b: 66 };
const METAL_RIVET_HEAD: Rgb = { r: 114, g: 122, b: 132 };

function applyMetalSeams(color: Rgb, x: number, y: number): Rgb {
  let result = color;
  const edgeDist = Math.min(x, y, SIZE - 1 - x, SIZE - 1 - y);
  if (edgeDist < 6) {
    result = blendColor(result, METAL_DARK_SEAM, 0.88);
  } else if (edgeDist < 10) {
    result = blendColor(result, METAL_EDGE_WEAR, 0.28);
  }

  const dySeam = Math.abs(y - METAL_SEAM_Y);
  if (edgeDist >= 6 && dySeam <= 2) {
    return blendColor(result, METAL_DARK_SEAM, 0.85);
  }
  if (edgeDist >= 6 && dySeam <= 5) {
    return blendColor(result, METAL_EDGE_WEAR, 0.22);
  }
  return result;
}

function applyMetalRivets(color: Rgb, x: number, y: number): Rgb {
  let result = color;
  for (const [rx, ry] of METAL_RIVETS) {
    const dist = Math.hypot(x - rx, y - ry);
    if (dist <= 6) {
      result = blendColor(result, METAL_RIVET_HEAD, 0.75);
    } else if (dist <= 10) {
      result = blendColor(result, METAL_RIVET_RING, 0.8);
    }
  }
  return result;
}

/**
 * Muted cool steel deck plate with panel border, off-center inspection seam, corner rivets,
 * brushed grain, light scratches, and a worn rust-orange edge marker along the +Z side (bottom).
 */
function generateMetalPlate(): Uint8Array {
  const data = new Uint8Array(SIZE * SIZE * CHANNELS);
  const coarse = createValueNoise(101, 8);
  const medium = createValueNoise(102, 24);
  const grain = createValueNoise(103, 96);

  for (let y = 0; y < SIZE; y++) {
    const plateBase = y < METAL_SEAM_Y ? METAL_BASE : METAL_ACCESS;
    for (let x = 0; x < SIZE; x++) {
      const nCoarse = coarse(x, y) - 0.5;
      const nMed = medium(x, y) - 0.5;
      // Anisotropic horizontal brushed metal streaks.
      const brush = grain(x * 0.2, y * 1.4) - 0.5;
      const variation = nCoarse * 16 + nMed * 9 + brush * 10;

      let color: Rgb = {
        r: plateBase.r + variation,
        g: plateBase.g + variation,
        b: plateBase.b + variation,
      };
      if (y >= 464 && y <= 488 && x >= 60 && x <= SIZE - 61) {
        const wearMask = 0.72 + nMed * 0.55 - Math.abs(nCoarse) * 0.35;
        color = blendColor(color, METAL_RUST_ACCENT, Math.max(0.25, wearMask));
      }
      color = applyMetalSeams(color, x, y);
      color = applyMetalRivets(color, x, y);
      setPixel(data, x, y, color);
    }
  }

  addScratches(data, 104, 48, 16);
  addScratches(data, 105, 24, -14);
  return data;
}

/**
 * Muted warm taupe-charcoal woven industrial corridor carpet tile, with directional ribbed weave,
 * dark perimeter backing seam, and a subtle darker woven trim strip along the +Z side (bottom).
 */
function generateCarpet(): Uint8Array {
  const data = new Uint8Array(SIZE * SIZE * CHANNELS);
  const wear = createValueNoise(201, 6);
  const tuft = createValueNoise(202, 32);
  const fiber = createValueNoise(203, 128);

  const baseWarm: Rgb = { r: 102, g: 88, b: 74 };
  const trimBand: Rgb = { r: 74, g: 64, b: 55 };
  const borderSeam: Rgb = { r: 54, g: 47, b: 41 };

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      // Directional horizontal ribbed cord weave (8 px pitch) with cross-stitching.
      const ribPhase = Math.sin((y / 8) * Math.PI * 2);
      const stitch = Math.sin((x / 5 + Math.floor(y / 8) * 0.5) * Math.PI * 2);
      const nWear = wear(x, y) - 0.5;
      const nTuft = tuft(x, y) - 0.5;
      const nFiber = fiber(x, y) - 0.5;

      let color: Rgb = { ...baseWarm };
      // Subtle woven trim band near the +Z (bottom) edge so tile rotation reads clearly.
      if (y >= 446 && y <= 496 && x >= 10 && x <= SIZE - 11) {
        color = blendColor(color, trimBand, 0.72);
      }

      const delta =
        ribPhase * 8 + stitch * 3.5 + nWear * 15 + nTuft * 10 + nFiber * 12;
      color = {
        r: color.r + delta,
        g: color.g + delta * 0.94,
        b: color.b + delta * 0.88,
      };

      // Subtle carpet tile join at the perimeter.
      const edgeDist = Math.min(x, y, SIZE - 1 - x, SIZE - 1 - y);
      if (edgeDist < 5) {
        color = blendColor(color, borderSeam, 0.72);
      }

      setPixel(data, x, y, color);
    }
  }

  return data;
}

const GRATING_FRAME_WIDTH = 22;
const GRATING_BAR_PITCH_X = 32;
const GRATING_BAR_HALF_WIDTH = 5;
const GRATING_TIE_PITCH_Y = 64;
const GRATING_TIE_HALF_WIDTH = 3;

const GRATING_GAP: Rgb = { r: 26, g: 30, b: 35 };
const GRATING_BEARING_BAR: Rgb = { r: 118, g: 127, b: 138 };
const GRATING_CROSS_BAR: Rgb = { r: 78, g: 85, b: 94 };
const GRATING_FRAME_STEEL: Rgb = { r: 86, g: 94, b: 103 };
const GRATING_FRAME_EDGE: Rgb = { r: 46, g: 52, b: 59 };
const GRATING_RUST_WEAR: Rgb = { r: 140, g: 82, b: 55 };

function sampleGratingFrame(
  x: number,
  y: number,
  edgeDist: number,
  nGrime: number,
  nWear: number,
  nGrain: number,
): Rgb {
  const v = nGrime * 14 + nWear * 8 + nGrain * 8;
  let color: Rgb = {
    r: GRATING_FRAME_STEEL.r + v,
    g: GRATING_FRAME_STEEL.g + v,
    b: GRATING_FRAME_STEEL.b + v,
  };
  const onSouthRail =
    y >= SIZE - GRATING_FRAME_WIDTH + 4 &&
    y <= SIZE - 5 &&
    x >= 36 &&
    x <= SIZE - 37;
  if (onSouthRail) {
    color = blendColor(color, GRATING_RUST_WEAR, 0.55 + nWear * 0.35);
  }
  if (edgeDist < 4 || edgeDist >= GRATING_FRAME_WIDTH - 2) {
    return blendColor(color, GRATING_FRAME_EDGE, 0.78);
  }
  return color;
}

function sampleGratingInterior(
  x: number,
  y: number,
  nGrime: number,
  nWear: number,
  nGrain: number,
): Rgb {
  const distFromBarCenter = Math.abs(
    ((x - GRATING_FRAME_WIDTH) % GRATING_BAR_PITCH_X) - GRATING_BAR_PITCH_X / 2,
  );
  if (distFromBarCenter <= GRATING_BAR_HALF_WIDTH) {
    const ridge = 1 - (distFromBarCenter / GRATING_BAR_HALF_WIDTH) * 0.22;
    const v = nWear * 14 + nGrain * 10;
    return {
      r: GRATING_BEARING_BAR.r * ridge + v,
      g: GRATING_BEARING_BAR.g * ridge + v,
      b: GRATING_BEARING_BAR.b * ridge + v,
    };
  }
  const distFromTieCenter = Math.abs(
    ((y - GRATING_FRAME_WIDTH) % GRATING_TIE_PITCH_Y) - GRATING_TIE_PITCH_Y / 2,
  );
  if (distFromTieCenter <= GRATING_TIE_HALF_WIDTH) {
    const v = nGrime * 10 + nGrain * 8;
    return {
      r: GRATING_CROSS_BAR.r + v,
      g: GRATING_CROSS_BAR.g + v,
      b: GRATING_CROSS_BAR.b + v,
    };
  }
  const v = nGrime * 8 + nGrain * 4;
  return {
    r: GRATING_GAP.r + v,
    g: GRATING_GAP.g + v,
    b: GRATING_GAP.b + v,
  };
}

/**
 * Heavy-duty dark industrial catwalk grating: deep recessed openings, parallel brushed-steel
 * bearing bars along Z, thinner transverse tie bars, sturdy outer frame, and worn rust-orange
 * accent wear on the +Z frame edge.
 */
function generateGrating(): Uint8Array {
  const data = new Uint8Array(SIZE * SIZE * CHANNELS);
  const grime = createValueNoise(301, 10);
  const wear = createValueNoise(302, 28);
  const grain = createValueNoise(303, 96);

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const nGrime = grime(x, y) - 0.5;
      const nWear = wear(x, y) - 0.5;
      const nGrain = grain(x, y) - 0.5;
      const edgeDist = Math.min(x, y, SIZE - 1 - x, SIZE - 1 - y);
      const color =
        edgeDist < GRATING_FRAME_WIDTH
          ? sampleGratingFrame(x, y, edgeDist, nGrime, nWear, nGrain)
          : sampleGratingInterior(x, y, nGrime, nWear, nGrain);
      setPixel(data, x, y, color);
    }
  }

  addScratches(data, 304, 28, 12);
  return data;
}

async function writeAndPrepare(
  name: string,
  pixels: Uint8Array,
): Promise<void> {
  const rawPath = `assets-raw/${name}/${name}.png`;
  const preparedPath = `assets/${name}/${name}.webp`;
  mkdirSync(dirname(rawPath), { recursive: true });
  await sharp(pixels, {
    raw: { width: SIZE, height: SIZE, channels: CHANNELS },
  })
    .png()
    .toFile(rawPath);

  execFileSync(
    process.execPath,
    ["scripts/assets/prepare-image.ts", rawPath, preparedPath],
    { stdio: "inherit" },
  );
}

await writeAndPrepare("floor-metal-plate", generateMetalPlate());
await writeAndPrepare("floor-carpet", generateCarpet());
await writeAndPrepare("floor-grating", generateGrating());
