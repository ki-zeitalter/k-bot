// Generates the handmade 3D models for walls, door, button, siren and lamp in `assets/` at no cost
// and prepares them as compressed GLB files via `scripts/assets/prepare.ts`.
//
//   node scripts/handmade-models.ts
//   node scripts/handmade-models.ts --out-dir=/tmp/out
//
// Writes raw GLBs to `assets-raw/` (ignored by Git) and prepares the finished GLBs into `assets/`.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { Document, NodeIO, type Texture } from "@gltf-transform/core";
import { KHRMaterialsEmissiveStrength } from "@gltf-transform/extensions";
import sharp from "sharp";

type Vec3 = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];

type MaterialKey =
  | "steel"
  | "steelLight"
  | "charcoal"
  | "recess"
  | "rust"
  | "glowCyan"
  | "glowAmber"
  | "glowWarm";

interface MaterialSpec {
  readonly name: string;
  readonly baseColor: Rgba;
  readonly roughness: number;
  readonly metallic: number;
  readonly textured: boolean;
  readonly emissive?: Vec3;
  readonly emissiveStrength?: number;
}

/** Muted industrial sci-fi palette matching `.agents/skills/make-asset/SKILL.md`. */
const MATERIALS: Record<MaterialKey, MaterialSpec> = {
  steel: {
    name: "SteelGrey",
    baseColor: [0.39, 0.43, 0.47, 1],
    roughness: 0.68,
    metallic: 0.52,
    textured: true,
  },
  steelLight: {
    name: "WornSteelTrim",
    baseColor: [0.49, 0.53, 0.58, 1],
    roughness: 0.6,
    metallic: 0.6,
    textured: true,
  },
  charcoal: {
    name: "DarkCharcoalSteel",
    baseColor: [0.21, 0.24, 0.27, 1],
    roughness: 0.72,
    metallic: 0.62,
    textured: true,
  },
  recess: {
    name: "DeepRecess",
    baseColor: [0.13, 0.15, 0.18, 1],
    roughness: 0.84,
    metallic: 0.45,
    textured: true,
  },
  rust: {
    name: "RustOrangeAccent",
    baseColor: [0.62, 0.34, 0.22, 1],
    roughness: 0.74,
    metallic: 0.22,
    textured: true,
  },
  glowCyan: {
    name: "GlowCyan",
    baseColor: [0.11, 0.16, 0.18, 1],
    roughness: 0.35,
    metallic: 0.1,
    textured: false,
    emissive: [0.16, 0.88, 0.98],
    emissiveStrength: 1.8,
  },
  glowAmber: {
    name: "GlowAmber",
    baseColor: [0.18, 0.13, 0.09, 1],
    roughness: 0.35,
    metallic: 0.1,
    textured: false,
    emissive: [0.98, 0.58, 0.12],
    emissiveStrength: 1.8,
  },
  glowWarm: {
    name: "GlowWarm",
    baseColor: [0.17, 0.16, 0.14, 1],
    roughness: 0.35,
    metallic: 0.05,
    textured: false,
    emissive: [0.98, 0.84, 0.58],
    emissiveStrength: 1.8,
  },
};

const TEXTURE_SIZE = 256;

/** Deterministic PRNG (Mulberry32) so running this script reproduces identical models. */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Deterministic periodic value noise so the brushed metal texture tiles seamlessly. */
function createPeriodicNoise(seed: number, gridSize: number) {
  const rand = createSeededRandom(seed);
  const grid = new Float64Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();

  return (x: number, y: number): number => {
    const gx = (x / TEXTURE_SIZE) * gridSize;
    const gy = (y / TEXTURE_SIZE) * gridSize;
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

/** Neutral grey tileable brushed-metal texture with light scratches and wear (no baked lighting). */
async function createMetalGrainPng(): Promise<Uint8Array> {
  const data = new Uint8Array(TEXTURE_SIZE * TEXTURE_SIZE * 3);
  const coarse = createPeriodicNoise(401, 8);
  const medium = createPeriodicNoise(402, 24);
  const fine = createPeriodicNoise(403, 64);

  for (let y = 0; y < TEXTURE_SIZE; y++) {
    for (let x = 0; x < TEXTURE_SIZE; x++) {
      const nCoarse = coarse(x, y) - 0.5;
      const nMed = medium(x, y) - 0.5;
      const brush = fine(x * 0.25, y * 1.5) - 0.5;
      const level = clampByte(220 + nCoarse * 26 + nMed * 16 + brush * 14);
      const offset = (y * TEXTURE_SIZE + x) * 3;
      data[offset] = level;
      data[offset + 1] = level;
      data[offset + 2] = level;
    }
  }

  const rand = createSeededRandom(404);
  for (let i = 0; i < 42; i++) {
    let x = rand() * TEXTURE_SIZE;
    let y = rand() * TEXTURE_SIZE;
    const angle = rand() * Math.PI * 2;
    const length = 10 + rand() * 38;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const steps = Math.ceil(length);
    const deltaBase = (rand() < 0.65 ? 1 : -1) * (10 + rand() * 14);
    for (let s = 0; s < steps; s++) {
      const px = ((Math.round(x) % TEXTURE_SIZE) + TEXTURE_SIZE) % TEXTURE_SIZE;
      const py = ((Math.round(y) % TEXTURE_SIZE) + TEXTURE_SIZE) % TEXTURE_SIZE;
      const delta = deltaBase * Math.sin((s / steps) * Math.PI);
      const offset = (py * TEXTURE_SIZE + px) * 3;
      const v = clampByte((data[offset] ?? 220) + delta);
      data[offset] = v;
      data[offset + 1] = v;
      data[offset + 2] = v;
      x += dx;
      y += dy;
    }
  }

  const png = await sharp(data, {
    raw: { width: TEXTURE_SIZE, height: TEXTURE_SIZE, channels: 3 },
  })
    .png()
    .toBuffer();
  return new Uint8Array(png);
}

interface MeshBucket {
  readonly positions: number[];
  readonly normals: number[];
  readonly uvs: number[];
  readonly indices: number[];
}

class ModelBuilder {
  private readonly buckets = new Map<MaterialKey, MeshBucket>();

  private bucketFor(material: MaterialKey): MeshBucket {
    let bucket = this.buckets.get(material);
    if (!bucket) {
      bucket = { positions: [], normals: [], uvs: [], indices: [] };
      this.buckets.set(material, bucket);
    }
    return bucket;
  }

  private pushQuad(
    bucket: MeshBucket,
    v0: Vec3,
    v1: Vec3,
    v2: Vec3,
    v3: Vec3,
    normal: Vec3,
    uv0: readonly [number, number],
    uv1: readonly [number, number],
    uv2: readonly [number, number],
    uv3: readonly [number, number],
  ): void {
    const base = bucket.positions.length / 3;
    bucket.positions.push(...v0, ...v1, ...v2, ...v3);
    bucket.normals.push(...normal, ...normal, ...normal, ...normal);
    bucket.uvs.push(...uv0, ...uv1, ...uv2, ...uv3);
    bucket.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Adds an axis-aligned box given explicit `[min, max]` bounds in metres. */
  addBoxBounds(
    material: MaterialKey,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
  ): void {
    const bucket = this.bucketFor(material);
    const sx = maxX - minX;
    const sy = maxY - minY;
    const sz = maxZ - minZ;

    // +Z front
    this.pushQuad(
      bucket,
      [minX, minY, maxZ],
      [maxX, minY, maxZ],
      [maxX, maxY, maxZ],
      [minX, maxY, maxZ],
      [0, 0, 1],
      [0, 0],
      [sx, 0],
      [sx, sy],
      [0, sy],
    );
    // -Z back
    this.pushQuad(
      bucket,
      [maxX, minY, minZ],
      [minX, minY, minZ],
      [minX, maxY, minZ],
      [maxX, maxY, minZ],
      [0, 0, -1],
      [0, 0],
      [sx, 0],
      [sx, sy],
      [0, sy],
    );
    // +X left (seen from model facing +Z)
    this.pushQuad(
      bucket,
      [maxX, minY, maxZ],
      [maxX, minY, minZ],
      [maxX, maxY, minZ],
      [maxX, maxY, maxZ],
      [1, 0, 0],
      [0, 0],
      [sz, 0],
      [sz, sy],
      [0, sy],
    );
    // -X right
    this.pushQuad(
      bucket,
      [minX, minY, minZ],
      [minX, minY, maxZ],
      [minX, maxY, maxZ],
      [minX, maxY, minZ],
      [-1, 0, 0],
      [0, 0],
      [sz, 0],
      [sz, sy],
      [0, sy],
    );
    // +Y top
    this.pushQuad(
      bucket,
      [minX, maxY, maxZ],
      [maxX, maxY, maxZ],
      [maxX, maxY, minZ],
      [minX, maxY, minZ],
      [0, 1, 0],
      [0, 0],
      [sx, 0],
      [sx, sz],
      [0, sz],
    );
    // -Y bottom
    this.pushQuad(
      bucket,
      [minX, minY, minZ],
      [maxX, minY, minZ],
      [maxX, minY, maxZ],
      [minX, minY, maxZ],
      [0, -1, 0],
      [0, 0],
      [sx, 0],
      [sx, sz],
      [0, sz],
    );
  }

  /** Adds a centered axis-aligned box by center `(cx, cy, cz)` and size `(sx, sy, sz)`. */
  addBox(
    material: MaterialKey,
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
  ): void {
    this.addBoxBounds(
      material,
      cx - sx / 2,
      cx + sx / 2,
      cy - sy / 2,
      cy + sy / 2,
      cz - sz / 2,
      cz + sz / 2,
    );
  }

  /** Adds an upright cylinder along Y from `minY` to `maxY`, centered at `(cx, cz)`. */
  addCylinder(
    material: MaterialKey,
    cx: number,
    cz: number,
    minY: number,
    maxY: number,
    radiusBottom: number,
    radiusTop = radiusBottom,
    segments = 16,
  ): void {
    const bucket = this.bucketFor(material);
    const height = maxY - minY;
    const slope = (radiusBottom - radiusTop) / Math.max(height, 1e-6);

    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);

      const n0Len = Math.hypot(1, slope);
      const n0: Vec3 = [c0 / n0Len, slope / n0Len, s0 / n0Len];
      const n1: Vec3 = [c1 / n0Len, slope / n0Len, s1 / n0Len];

      const base = bucket.positions.length / 3;
      const u0 = (i / segments) * Math.PI * 2 * radiusBottom;
      const u1 = ((i + 1) / segments) * Math.PI * 2 * radiusBottom;
      bucket.positions.push(
        cx + c0 * radiusBottom,
        minY,
        cz + s0 * radiusBottom,
        cx + c1 * radiusBottom,
        minY,
        cz + s1 * radiusBottom,
        cx + c1 * radiusTop,
        maxY,
        cz + s1 * radiusTop,
        cx + c0 * radiusTop,
        maxY,
        cz + s0 * radiusTop,
      );
      bucket.normals.push(...n0, ...n1, ...n1, ...n0);
      bucket.uvs.push(u0, 0, u1, 0, u1, height, u0, height);
      // Outward CCW winding when viewed from outside (+X -> -Z around +Y).
      bucket.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }

    // Top and bottom caps.
    for (const [y, radius, ny] of [
      [maxY, radiusTop, 1],
      [minY, radiusBottom, -1],
    ] as const) {
      if (radius <= 0) continue;
      const centerIndex = bucket.positions.length / 3;
      bucket.positions.push(cx, y, cz);
      bucket.normals.push(0, ny, 0);
      bucket.uvs.push(0.5, 0.5);
      for (let i = 0; i < segments; i++) {
        const angle = (i / segments) * Math.PI * 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        bucket.positions.push(cx + c * radius, y, cz + s * radius);
        bucket.normals.push(0, ny, 0);
        bucket.uvs.push(0.5 + c * radius, 0.5 + s * radius);
      }
      for (let i = 0; i < segments; i++) {
        const cur = centerIndex + 1 + i;
        const next = centerIndex + 1 + ((i + 1) % segments);
        if (ny > 0) bucket.indices.push(centerIndex, next, cur);
        else bucket.indices.push(centerIndex, cur, next);
      }
    }
  }

  /** Adds a smooth upper dome centered at `(cx, baseY, cz)` with horizontal `radius` and `height`. */
  addDome(
    material: MaterialKey,
    cx: number,
    baseY: number,
    cz: number,
    radius: number,
    height: number,
    segments = 16,
    rings = 6,
  ): void {
    const bucket = this.bucketFor(material);
    const startIndex = bucket.positions.length / 3;

    for (let r = 0; r <= rings; r++) {
      const phi = (r / rings) * (Math.PI / 2);
      const cosPhi = Math.cos(phi);
      const sinPhi = Math.sin(phi);
      const ringRadius = radius * cosPhi;
      const y = baseY + height * sinPhi;

      for (let s = 0; s <= segments; s++) {
        const theta = (s / segments) * Math.PI * 2;
        const c = Math.cos(theta);
        const sn = Math.sin(theta);
        const nx = c * cosPhi;
        const ny = (radius / Math.max(height, 1e-6)) * sinPhi;
        const nz = sn * cosPhi;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        bucket.positions.push(cx + c * ringRadius, y, cz + sn * ringRadius);
        bucket.normals.push(nx / nLen, ny / nLen, nz / nLen);
        bucket.uvs.push(s / segments, r / rings);
      }
    }

    const row = segments + 1;
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segments; s++) {
        const a = startIndex + r * row + s;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        bucket.indices.push(a, d, b, a, c, d);
      }
    }
  }

  buildDocument(name: string, metalGrainPng: Uint8Array): Document {
    const doc = new Document();
    const buffer = doc.createBuffer(name);
    const scene = doc.createScene(name);
    const mesh = doc.createMesh(name);
    const emissiveExt = doc.createExtension(KHRMaterialsEmissiveStrength);

    let metalTexture: Texture | undefined;
    const getMetalTexture = (): Texture => {
      metalTexture ??= doc
        .createTexture("MetalGrain")
        .setImage(metalGrainPng)
        .setMimeType("image/png");
      return metalTexture;
    };

    for (const [key, bucket] of this.buckets) {
      const spec = MATERIALS[key];
      const mat = doc
        .createMaterial(spec.name)
        .setBaseColorFactor([...spec.baseColor])
        .setRoughnessFactor(spec.roughness)
        .setMetallicFactor(spec.metallic);
      if (spec.textured) mat.setBaseColorTexture(getMetalTexture());
      if (spec.emissive) {
        mat.setEmissiveFactor([...spec.emissive]);
        if (spec.emissiveStrength !== undefined) {
          mat.setExtension(
            "KHR_materials_emissive_strength",
            emissiveExt
              .createEmissiveStrength()
              .setEmissiveStrength(spec.emissiveStrength),
          );
        }
      }

      const positions = doc
        .createAccessor(`${key}_POSITION`)
        .setType("VEC3")
        .setArray(new Float32Array(bucket.positions))
        .setBuffer(buffer);
      const normals = doc
        .createAccessor(`${key}_NORMAL`)
        .setType("VEC3")
        .setArray(new Float32Array(bucket.normals))
        .setBuffer(buffer);
      const uvs = doc
        .createAccessor(`${key}_TEXCOORD_0`)
        .setType("VEC2")
        .setArray(new Float32Array(bucket.uvs))
        .setBuffer(buffer);
      const indices = doc
        .createAccessor(`${key}_INDICES`)
        .setType("SCALAR")
        .setArray(new Uint16Array(bucket.indices))
        .setBuffer(buffer);

      const primitive = doc
        .createPrimitive()
        .setMaterial(mat)
        .setAttribute("POSITION", positions)
        .setAttribute("NORMAL", normals)
        .setAttribute("TEXCOORD_0", uvs)
        .setIndices(indices);
      mesh.addPrimitive(primitive);
    }

    const node = doc.createNode(name).setMesh(mesh);
    scene.addChild(node);
    doc.getRoot().setDefaultScene(scene);
    return doc;
  }
}

const WALL_HEIGHT = 3.0;
const WALL_THICKNESS = 0.3;
const WALL_HALF_Z = WALL_THICKNESS / 2;
const WALL_CORE_HALF_Z = 0.13;
const WALL_PLINTH_TOP = 0.24;
const WALL_COPING_BOTTOM = 2.74;
const WALL_MID_RAIL_BOTTOM = 1.12;
const WALL_MID_RAIL_TOP = 1.24;
const WALL_ACCENT_BOTTOM = 1.03;
const WALL_END_STILE_WIDTH = 0.06;

/**
 * Modular industrial wall in 1 m bays: height 3.00 m, thickness 0.30 m, length `bays` metres.
 * Flush full-depth end stiles at `x = ±length/2` ensure adjacent walls and door frames meet with no gap.
 * The front (+Z) side carries a worn rust-orange stripe beneath the mid-rail so orientation reads clearly.
 */
function buildWall(bays: number): ModelBuilder {
  const builder = new ModelBuilder();
  const halfLen = bays / 2;

  // Base plinth and top coping beam span the full length and thickness.
  builder.addBoxBounds(
    "charcoal",
    -halfLen,
    halfLen,
    0,
    WALL_PLINTH_TOP,
    -WALL_HALF_Z,
    WALL_HALF_Z,
  );
  builder.addBoxBounds(
    "charcoal",
    -halfLen,
    halfLen,
    WALL_COPING_BOTTOM,
    WALL_HEIGHT,
    -WALL_HALF_Z,
    WALL_HALF_Z,
  );

  // Flush full-height end stiles so walls butt together cleanly with zero gaps.
  builder.addBoxBounds(
    "charcoal",
    -halfLen,
    -halfLen + WALL_END_STILE_WIDTH,
    WALL_PLINTH_TOP,
    WALL_COPING_BOTTOM,
    -WALL_HALF_Z,
    WALL_HALF_Z,
  );
  builder.addBoxBounds(
    "charcoal",
    halfLen - WALL_END_STILE_WIDTH,
    halfLen,
    WALL_PLINTH_TOP,
    WALL_COPING_BOTTOM,
    -WALL_HALF_Z,
    WALL_HALF_Z,
  );

  // Intermediate vertical pilasters every 1 m between bays.
  for (let i = 1; i < bays; i++) {
    const px = -halfLen + i;
    builder.addBoxBounds(
      "charcoal",
      px - 0.05,
      px + 0.05,
      WALL_PLINTH_TOP,
      WALL_COPING_BOTTOM,
      -WALL_HALF_Z,
      WALL_HALF_Z,
    );
  }

  // Main armored wall core (0.26 m thick — thicker than 1 or 3 door leaves).
  builder.addBoxBounds(
    "steel",
    -halfLen + WALL_END_STILE_WIDTH,
    halfLen - WALL_END_STILE_WIDTH,
    WALL_PLINTH_TOP,
    WALL_COPING_BOTTOM,
    -WALL_CORE_HALF_Z,
    WALL_CORE_HALF_Z,
  );

  // Horizontal mid-rail rib on both sides and rust-orange accent band on the +Z front face.
  builder.addBoxBounds(
    "steelLight",
    -halfLen + WALL_END_STILE_WIDTH,
    halfLen - WALL_END_STILE_WIDTH,
    WALL_MID_RAIL_BOTTOM,
    WALL_MID_RAIL_TOP,
    -0.144,
    0.144,
  );
  builder.addBoxBounds(
    "rust",
    -halfLen + WALL_END_STILE_WIDTH,
    halfLen - WALL_END_STILE_WIDTH,
    WALL_ACCENT_BOTTOM,
    WALL_MID_RAIL_BOTTOM,
    WALL_CORE_HALF_Z,
    0.142,
  );

  // Subtle upper recessed armor panel trim per 1 m bay on front and back.
  for (let i = 0; i < bays; i++) {
    const x0 = -halfLen + i + 0.1;
    const x1 = -halfLen + i + 0.9;
    builder.addBoxBounds(
      "steelLight",
      x0,
      x1,
      1.36,
      2.62,
      WALL_CORE_HALF_Z,
      0.138,
    );
    builder.addBoxBounds(
      "steelLight",
      x0,
      x1,
      1.36,
      2.62,
      -0.138,
      -WALL_CORE_HALF_Z,
    );
    // Lower kick panel on both faces.
    builder.addBoxBounds("recess", x0, x1, 0.32, 0.94, WALL_CORE_HALF_Z, 0.136);
    builder.addBoxBounds(
      "recess",
      x0,
      x1,
      0.32,
      0.94,
      -0.136,
      -WALL_CORE_HALF_Z,
    );
  }

  return builder;
}

const DOOR_FRAME_WIDTH = 2.0;
const DOOR_OPENING_WIDTH = 1.6;
const DOOR_OPENING_HEIGHT = 2.3;
const DOOR_LEAF_THICKNESS = 0.06;

/**
 * Industrial door frame: outer size 2.00 × 3.00 × 0.30 m matching the modular walls,
 * with a clear 1.60 × 2.30 m opening (comfortably larger than the 1.13 × 1.85 m android).
 */
function buildDoorFrame(): ModelBuilder {
  const builder = new ModelBuilder();
  const halfOuter = DOOR_FRAME_WIDTH / 2;
  const halfOpen = DOOR_OPENING_WIDTH / 2;

  // Left and right jambs: flush full-depth outer stiles at x = ±1.00 m, plinth & top cap,
  // and a slightly recessed jamb core (z ∈ [-0.142, +0.142]) so the trim faceplates never z-fight.
  for (const side of [-1, 1] as const) {
    const outerX0 = side < 0 ? -halfOuter : halfOuter - 0.05;
    const outerX1 = side < 0 ? -halfOuter + 0.05 : halfOuter;
    const innerX0 = side < 0 ? -halfOuter + 0.05 : halfOpen;
    const innerX1 = side < 0 ? -halfOpen : halfOuter - 0.05;
    const plateX0 = side < 0 ? -0.94 : 0.83;
    const plateX1 = side < 0 ? -0.83 : 0.94;

    // Flush outer edge stile (full height, full depth 0.30 m).
    builder.addBoxBounds(
      "charcoal",
      outerX0,
      outerX1,
      0,
      WALL_HEIGHT,
      -WALL_HALF_Z,
      WALL_HALF_Z,
    );
    // Jamb plinth and header corner blocks (full depth 0.30 m).
    builder.addBoxBounds(
      "charcoal",
      innerX0,
      innerX1,
      0,
      WALL_PLINTH_TOP,
      -WALL_HALF_Z,
      WALL_HALF_Z,
    );
    builder.addBoxBounds(
      "charcoal",
      innerX0,
      innerX1,
      DOOR_OPENING_HEIGHT,
      WALL_HEIGHT,
      -WALL_HALF_Z,
      WALL_HALF_Z,
    );
    // Recessed middle jamb core (z ∈ [-0.142, +0.142]).
    builder.addBoxBounds(
      "charcoal",
      innerX0,
      innerX1,
      WALL_PLINTH_TOP,
      DOOR_OPENING_HEIGHT,
      -0.142,
      0.142,
    );
    // Raised steel-grey faceplates sitting cleanly outside the core without coplanar overlap.
    builder.addBoxBounds(
      "steelLight",
      plateX0,
      plateX1,
      WALL_PLINTH_TOP + 0.04,
      DOOR_OPENING_HEIGHT - 0.04,
      0.142,
      0.149,
    );
    builder.addBoxBounds(
      "steelLight",
      plateX0,
      plateX1,
      WALL_PLINTH_TOP + 0.04,
      DOOR_OPENING_HEIGHT - 0.04,
      -0.149,
      -0.142,
    );
  }

  // Top coping beam (matches adjacent walls' top beam) and lower lintel soffit bar.
  builder.addBoxBounds(
    "charcoal",
    -halfOpen,
    halfOpen,
    WALL_COPING_BOTTOM,
    WALL_HEIGHT,
    -WALL_HALF_Z,
    WALL_HALF_Z,
  );
  builder.addBoxBounds(
    "charcoal",
    -halfOpen,
    halfOpen,
    DOOR_OPENING_HEIGHT,
    DOOR_OPENING_HEIGHT + 0.08,
    -WALL_HALF_Z,
    WALL_HALF_Z,
  );

  // Header core and paneled fascia.
  builder.addBoxBounds(
    "steel",
    -halfOpen,
    halfOpen,
    DOOR_OPENING_HEIGHT + 0.08,
    WALL_COPING_BOTTOM,
    -WALL_CORE_HALF_Z,
    WALL_CORE_HALF_Z,
  );
  builder.addBoxBounds(
    "steelLight",
    -0.72,
    0.72,
    2.49,
    2.69,
    WALL_CORE_HALF_Z,
    0.142,
  );
  builder.addBoxBounds(
    "steelLight",
    -0.72,
    0.72,
    2.49,
    2.69,
    -0.142,
    -WALL_CORE_HALF_Z,
  );

  // Rust-orange header stripe along the +Z front lintel.
  builder.addBoxBounds(
    "rust",
    -halfOpen,
    halfOpen,
    DOOR_OPENING_HEIGHT + 0.08,
    2.47,
    WALL_CORE_HALF_Z,
    0.145,
  );

  // Low floor guide rails flanking the central leaf channel (z ∈ [-0.11, +0.11] stays open).
  builder.addBoxBounds("recess", -halfOpen, halfOpen, 0, 0.015, 0.11, 0.135);
  builder.addBoxBounds("recess", -halfOpen, halfOpen, 0, 0.015, -0.135, -0.11);

  return builder;
}

/**
 * Industrial sliding door leaf: 1.60 × 2.30 × 0.06 m.
 * Fits flush inside `door-frame`, and its 0.06 m depth lets either one leaf (sliding door)
 * or three parallel leaves (three-leaf door, 0.20 m combined) disappear completely inside a 0.30 m wall.
 */
function buildDoorLeaf(): ModelBuilder {
  const builder = new ModelBuilder();
  const halfW = DOOR_OPENING_WIDTH / 2;
  const halfZ = DOOR_LEAF_THICKNESS / 2;
  const coreZ = 0.021;
  const border = 0.08;

  // Heavy perimeter frame.
  builder.addBoxBounds(
    "charcoal",
    -halfW,
    -halfW + border,
    0,
    DOOR_OPENING_HEIGHT,
    -halfZ,
    halfZ,
  );
  builder.addBoxBounds(
    "charcoal",
    halfW - border,
    halfW,
    0,
    DOOR_OPENING_HEIGHT,
    -halfZ,
    halfZ,
  );
  builder.addBoxBounds(
    "charcoal",
    -halfW + border,
    halfW - border,
    0,
    0.1,
    -halfZ,
    halfZ,
  );
  builder.addBoxBounds(
    "charcoal",
    -halfW + border,
    halfW - border,
    DOOR_OPENING_HEIGHT - 0.1,
    DOOR_OPENING_HEIGHT,
    -halfZ,
    halfZ,
  );

  // Armored core panel.
  builder.addBoxBounds(
    "steel",
    -halfW + border,
    halfW - border,
    0.1,
    DOOR_OPENING_HEIGHT - 0.1,
    -coreZ,
    coreZ,
  );

  // Horizontal mid stiffener and vertical center rib.
  builder.addBoxBounds(
    "charcoal",
    -halfW + border,
    halfW - border,
    1.06,
    1.18,
    -0.028,
    0.028,
  );
  builder.addBoxBounds("charcoal", -0.04, 0.04, 0.1, 2.2, -0.027, 0.027);

  // Front (+Z) worn rust-orange warning band and recessed lock/handle plate.
  builder.addBoxBounds(
    "rust",
    -halfW + border,
    halfW - border,
    0.96,
    1.06,
    coreZ,
    0.029,
  );
  builder.addBoxBounds("steelLight", -0.66, -0.52, 0.9, 1.32, coreZ, halfZ);

  // Upper and lower inset armor plates on both sides.
  for (const [x0, x1] of [
    [-0.64, -0.1],
    [0.1, 0.64],
  ] as const) {
    builder.addBoxBounds("steelLight", x0, x1, 1.28, 2.1, coreZ, 0.026);
    builder.addBoxBounds("steelLight", x0, x1, 1.28, 2.1, -0.026, -coreZ);
    builder.addBoxBounds("recess", x0, x1, 0.2, 0.86, coreZ, 0.025);
    builder.addBoxBounds("recess", x0, x1, 0.2, 0.86, -0.025, -coreZ);
  }

  return builder;
}

/**
 * Wall-mounted industrial push-button switch: 0.26 × 0.34 × 0.14 m, facing +Z.
 * Features a prominent glowing cyan push pad and status bar on the +Z front face.
 */
function buildButton(): ModelBuilder {
  const builder = new ModelBuilder();

  // Flat wall-mount backplate (z ∈ [-0.07, -0.03]).
  builder.addBoxBounds("charcoal", -0.13, 0.13, 0, 0.34, -0.07, -0.03);

  // Corner mounting bolt heads on the backplate.
  for (const bx of [-0.112, 0.112]) {
    for (const by of [0.018, 0.322]) {
      builder.addBox("steelLight", bx, by, -0.026, 0.018, 0.018, 0.01);
    }
  }

  // Main stepped steel-grey housing body.
  builder.addBoxBounds("steel", -0.115, 0.115, 0.02, 0.32, -0.03, 0.035);

  // Protective top hood and side shrouds framing the button.
  builder.addBoxBounds("charcoal", -0.12, 0.12, 0.295, 0.33, -0.03, 0.052);
  builder.addBoxBounds("charcoal", -0.12, -0.1, 0.03, 0.295, -0.03, 0.048);
  builder.addBoxBounds("charcoal", 0.1, 0.12, 0.03, 0.295, -0.03, 0.048);

  // Rust-orange lower accent collar.
  builder.addBoxBounds("rust", -0.105, 0.105, 0.025, 0.065, 0.035, 0.052);

  // Recessed dark bezel around the push pad.
  builder.addBoxBounds("recess", -0.085, 0.085, 0.085, 0.235, 0.035, 0.048);

  // Prominent glowing cyan push button (reaches z = +0.07) and status indicator bar.
  builder.addBoxBounds("glowCyan", -0.068, 0.068, 0.102, 0.218, 0.048, 0.07);
  builder.addBoxBounds("glowCyan", -0.068, 0.068, 0.252, 0.278, 0.035, 0.052);

  return builder;
}

/**
 * Industrial warning siren / alarm beacon: 0.28 × 0.34 × 0.30 m, facing +Z.
 * Features a 360° glowing amber beacon dome inside a protective steel cage,
 * with a front (+Z) acoustic louver horn on its bolted base.
 */
function buildSirenModel(): ModelBuilder {
  const builder = new ModelBuilder();

  // Heavy cylindrical base, stepped steel collar, and rust-orange warning band.
  builder.addCylinder("charcoal", 0, 0, 0, 0.06, 0.14, 0.14, 16);
  builder.addCylinder("steel", 0, 0, 0.06, 0.095, 0.128, 0.122, 16);
  builder.addCylinder("rust", 0, 0, 0.095, 0.135, 0.118, 0.112, 16);

  // Front (+Z) acoustic horn housing, recessed grille, and raised louver slats (reaches z = +0.15).
  builder.addBoxBounds("charcoal", -0.06, 0.06, 0.015, 0.115, 0.09, 0.143);
  builder.addBoxBounds("recess", -0.046, 0.046, 0.028, 0.102, 0.143, 0.147);
  builder.addBoxBounds("steelLight", -0.044, 0.044, 0.046, 0.056, 0.147, 0.15);
  builder.addBoxBounds("steelLight", -0.044, 0.044, 0.074, 0.084, 0.147, 0.15);

  // Rear (-Z) armored conduit junction box balancing z to -0.15.
  builder.addBoxBounds("charcoal", -0.04, 0.04, 0.015, 0.085, -0.15, -0.095);

  // Glowing amber beacon cylinder + smooth dome top.
  builder.addCylinder("glowAmber", 0, 0, 0.135, 0.245, 0.092, 0.092, 16);
  builder.addDome("glowAmber", 0, 0.245, 0, 0.092, 0.08, 16, 6);

  // Protective cage guard: 4 vertical struts at 45° diagonals and a top cap disk (max.y = 0.34).
  const strutDist = 0.104;
  for (const angleDeg of [45, 135, 225, 315]) {
    const rad = (angleDeg * Math.PI) / 180;
    builder.addBox(
      "charcoal",
      Math.cos(rad) * strutDist,
      0.222,
      Math.sin(rad) * strutDist,
      0.016,
      0.194,
      0.016,
    );
  }
  builder.addCylinder("charcoal", 0, 0, 0.315, 0.34, 0.078, 0.068, 16);

  return builder;
}

/**
 * Industrial hooded bulkhead lamp fixture: 0.56 × 0.24 × 0.22 m, facing +Z.
 * Features a wide glowing warm-white diffuser bar protected by a steel hood and cage ribs.
 */
function buildLamp(): ModelBuilder {
  const builder = new ModelBuilder();

  // Wall-mount backplate (z ∈ [-0.11, -0.075]).
  builder.addBoxBounds("charcoal", -0.28, 0.28, 0, 0.24, -0.11, -0.075);

  // Upper protective steel hood projecting to z = +0.11.
  builder.addBoxBounds("steel", -0.26, 0.26, 0.155, 0.235, -0.075, 0.11);
  builder.addBoxBounds("steelLight", -0.24, 0.24, 0.225, 0.24, -0.075, 0.095);

  // Lower base rail and left/right heavy end cheeks.
  builder.addBoxBounds("charcoal", -0.26, 0.26, 0.005, 0.045, -0.075, 0.065);
  builder.addBoxBounds("charcoal", -0.275, -0.225, 0.01, 0.235, -0.075, 0.095);
  builder.addBoxBounds("charcoal", 0.225, 0.275, 0.01, 0.235, -0.075, 0.095);

  // Rust-orange accent end-caps on both sides.
  builder.addBoxBounds("rust", -0.28, -0.272, 0.05, 0.19, -0.06, 0.08);
  builder.addBoxBounds("rust", 0.272, 0.28, 0.05, 0.19, -0.06, 0.08);

  // Wide glowing warm diffuser bar facing +Z and slightly downward.
  builder.addBoxBounds("glowWarm", -0.225, 0.225, 0.045, 0.155, -0.03, 0.085);

  // Two slim dark-steel protective cage bars across the front of the diffuser.
  for (const x of [-0.09, 0.09]) {
    builder.addBox("charcoal", x, 0.1, 0.093, 0.014, 0.12, 0.016);
  }

  return builder;
}

const MODELS: ReadonlyArray<{
  readonly name: string;
  readonly build: () => ModelBuilder;
}> = [
  { name: "wall-1m", build: () => buildWall(1) },
  { name: "wall-2m", build: () => buildWall(2) },
  { name: "wall-4m", build: () => buildWall(4) },
  { name: "door-frame", build: buildDoorFrame },
  { name: "door-leaf", build: buildDoorLeaf },
  { name: "button", build: buildButton },
  { name: "siren-model", build: buildSirenModel },
  { name: "lamp", build: buildLamp },
];

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      "out-dir": { type: "string", default: "assets" },
      "raw-dir": { type: "string", default: "assets-raw" },
    },
  });
  const outDir = values["out-dir"];
  const rawDir = values["raw-dir"];

  const io = new NodeIO().registerExtensions([KHRMaterialsEmissiveStrength]);
  const metalGrainPng = await createMetalGrainPng();

  for (const { name, build } of MODELS) {
    const rawPath = join(rawDir, name, `${name}.glb`);
    const preparedPath = join(outDir, name, `${name}.glb`);
    mkdirSync(dirname(rawPath), { recursive: true });
    mkdirSync(dirname(preparedPath), { recursive: true });
    await io.write(rawPath, build().buildDocument(name, metalGrainPng));

    execFileSync(
      process.execPath,
      ["scripts/assets/prepare.ts", rawPath, preparedPath],
      { stdio: "inherit" },
    );
  }
}

await main();
