import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Document, Material } from "@gltf-transform/core";
import type { EmissiveStrength } from "@gltf-transform/extensions";
import { Box3, Matrix4, Vector3 } from "three";
import { describe, expect, test } from "vitest";
import {
  parseAssetData,
  type AssetData,
} from "../scripts/assets/asset-data.ts";
import { checkModel } from "../scripts/assets/model-check.ts";
import { readFinishedModel } from "../scripts/assets/model-files.ts";
import {
  listShownMaterials,
  measure,
  sceneOf,
} from "../scripts/assets/model-geometry.ts";

interface MeasuredAsset {
  readonly doc: Document;
  readonly box: Box3;
  readonly size: Vector3;
  readonly center: Vector3;
}

interface WorldTriangle {
  readonly material: Material | null;
  readonly a: Vector3;
  readonly b: Vector3;
  readonly c: Vector3;
  readonly box: Box3;
}

function readMetadata(name: string): AssetData {
  const parsed = parseAssetData(
    readFileSync(`assets/${name}/asset.json`, "utf8"),
  );
  if (!("data" in parsed)) {
    throw new Error(
      `Invalid asset.json for ${name}: ${parsed.problems.join(", ")}`,
    );
  }
  return parsed.data;
}

function isGlowingMaterial(material: Material | null): boolean {
  if (!material) return false;
  return (
    material.getEmissiveTexture() !== null ||
    material.getEmissiveFactor().some((channel) => channel > 0)
  );
}

async function measureAsset(name: string): Promise<MeasuredAsset> {
  const path = `assets/${name}/${name}.glb`;
  const doc = await readFinishedModel(path);
  const box = measure(doc);
  return {
    doc,
    box,
    size: box.getSize(new Vector3()),
    center: box.getCenter(new Vector3()),
  };
}

/** Validates handmade metadata, `checkModel`, and origin placement, returning the measured model. */
async function expectValidHandmadeModel(name: string): Promise<MeasuredAsset> {
  const glbPath = `assets/${name}/${name}.glb`;
  expect(existsSync(glbPath)).toBe(true);

  const meta = readMetadata(name);
  expect(meta.kind).toBe("model");
  expect(meta.origin).toBe("handmade");
  expect(meta.author).toBe("ki-zeitalter");

  const report = await checkModel(glbPath);
  expect(report.problems).toEqual([]);
  expect(report.limits.triangles).toEqual([]);
  expect(report.limits["texture size"]).toEqual([]);
  expect(report.warnings).toEqual([]);

  const measured = await measureAsset(name);
  expect(measured.center.x).toBeCloseTo(0, 2);
  expect(measured.box.min.y).toBeCloseTo(0, 2);
  expect(measured.center.z).toBeCloseTo(0, 2);
  return measured;
}

/** Iterates all world-space triangles of the default scene of a prepared GLB. */
function listWorldTriangles(doc: Document): WorldTriangle[] {
  const triangles: WorldTriangle[] = [];
  sceneOf(doc)?.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const matrix = new Matrix4().fromArray(node.getWorldMatrix());
    for (const primitive of mesh.listPrimitives()) {
      const positions = primitive.getAttribute("POSITION");
      if (!positions) continue;
      const material = primitive.getMaterial();
      const indices = primitive.getIndices();
      const readVertex = (index: number): Vector3 => {
        const [x = 0, y = 0, z = 0] = positions.getElement(index, []);
        return new Vector3(x, y, z).applyMatrix4(matrix);
      };
      const count = indices ? indices.getCount() : positions.getCount();
      for (let i = 0; i + 2 < count; i += 3) {
        const a = readVertex(indices ? indices.getScalar(i) : i);
        const b = readVertex(indices ? indices.getScalar(i + 1) : i + 1);
        const c = readVertex(indices ? indices.getScalar(i + 2) : i + 2);
        const box = new Box3().setFromPoints([a, b, c]);
        triangles.push({ material, a, b, c, box });
      }
    }
  });
  return triangles;
}

/** Verifies both outer X end faces span full height (0..height) and full thickness (±halfZ). */
function expectFlushEndFaces(
  doc: Document,
  length: number,
  height: number,
  halfZ: number,
  tolerance = 0.005,
): void {
  const triangles = listWorldTriangles(doc);
  for (const endX of [-length / 2, length / 2]) {
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let count = 0;
    for (const tri of triangles) {
      for (const v of [tri.a, tri.b, tri.c]) {
        if (Math.abs(v.x - endX) <= tolerance) {
          minY = Math.min(minY, v.y);
          maxY = Math.max(maxY, v.y);
          minZ = Math.min(minZ, v.z);
          maxZ = Math.max(maxZ, v.z);
          count += 1;
        }
      }
    }
    expect(count).toBeGreaterThan(0);
    expect(minY).toBeCloseTo(0, 2);
    expect(maxY).toBeCloseTo(height, 2);
    expect(minZ).toBeCloseTo(-halfZ, 2);
    expect(maxZ).toBeCloseTo(halfZ, 2);
  }
}

/**
 * Measures the actual clear doorway opening from the triangles of `door-frame.glb`:
 * finds the innermost jamb edges above floor guide-rail height (0.02 m) and the lowest
 * lintel face spanning across x = 0, and ensures no triangle intrudes into that rectangle.
 */
function measureDoorwayOpening(doc: Document): {
  width: number;
  height: number;
  intrudingTriangles: number;
} {
  const triangles = listWorldTriangles(doc);
  const floorClearance = 0.02;

  // Lowest header/lintel triangle spanning across the horizontal center (x = 0) above the floor rail.
  let openingHeight = Infinity;
  for (const { box } of triangles) {
    if (box.min.x < 0 && box.max.x > 0 && box.min.y > floorClearance) {
      openingHeight = Math.min(openingHeight, box.min.y);
    }
  }

  // Innermost left and right jamb edges within the vertical doorway zone.
  let leftEdge = -Infinity;
  let rightEdge = Infinity;
  for (const { box } of triangles) {
    if (box.max.y <= floorClearance || box.min.y >= openingHeight - 0.01) {
      continue;
    }
    if (box.max.x <= 0) leftEdge = Math.max(leftEdge, box.max.x);
    if (box.min.x >= 0) rightEdge = Math.min(rightEdge, box.min.x);
  }

  // Confirm no triangle intersects the measured clear rectangle.
  const margin = 0.005;
  const intrudingTriangles = triangles.filter(
    ({ box }) =>
      box.max.x > leftEdge + margin &&
      box.min.x < rightEdge - margin &&
      box.max.y > floorClearance &&
      box.min.y < openingHeight - margin,
  ).length;

  return {
    width: rightEdge - leftEdge,
    height: openingHeight,
    intrudingTriangles,
  };
}

/** Measures the Z thickness of a wall across an interior panel point (away from edge stiles and pilasters). */
function measureWallCoreThickness(doc: Document): number {
  const sampleX = -0.5;
  const sampleY = 1.8;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const { box } of listWorldTriangles(doc)) {
    if (
      box.min.x <= sampleX &&
      box.max.x >= sampleX &&
      box.min.y <= sampleY &&
      box.max.y >= sampleY
    ) {
      minZ = Math.min(minZ, box.min.z);
      maxZ = Math.max(maxZ, box.max.z);
    }
  }
  return maxZ - minZ;
}

function measureGlowingBounds(doc: Document): Box3 {
  const box = new Box3();
  for (const tri of listWorldTriangles(doc)) {
    if (!isGlowingMaterial(tri.material)) continue;
    box.union(tri.box);
  }
  return box;
}

describe("handmade wall models", () => {
  const WALL_SPECS = [
    { name: "wall-1m", length: 1.0 },
    { name: "wall-2m", length: 2.0 },
    { name: "wall-4m", length: 4.0 },
  ] as const;

  for (const { name, length } of WALL_SPECS) {
    test(`${name} passes checks, stands on origin, and fits end-to-end without gaps`, async () => {
      const { doc, size } = await expectValidHandmadeModel(name);
      expect(size.x).toBeCloseTo(length, 2);
      expect(size.y).toBeCloseTo(3.0, 2);
      expect(size.z).toBeCloseTo(0.3, 2);
      expectFlushEndFaces(doc, length, 3.0, 0.15);
    });
  }
});

describe("handmade door frame and door leaf models", () => {
  test("door-frame passes checks, matches wall profile, and its measured opening clears the android", async () => {
    const { doc, size } = await expectValidHandmadeModel("door-frame");
    expect(size.x).toBeCloseTo(2.0, 2);
    expect(size.y).toBeCloseTo(3.0, 2);
    expect(size.z).toBeCloseTo(0.3, 2);
    expectFlushEndFaces(doc, 2.0, 3.0, 0.15);

    const opening = measureDoorwayOpening(doc);
    expect(opening.intrudingTriangles).toBe(0);
    expect(opening.width).toBeCloseTo(1.6, 2);
    expect(opening.height).toBeCloseTo(2.3, 2);

    const android = await measureAsset("android");
    expect(opening.width).toBeGreaterThan(android.size.x + 0.3);
    expect(opening.height).toBeGreaterThan(android.size.y + 0.3);
  });

  test("door-leaf fits its measured frame opening and disappears into an adjacent wall for single and three-leaf doors", async () => {
    const leaf = await expectValidHandmadeModel("door-leaf");
    const frame = await measureAsset("door-frame");
    const opening = measureDoorwayOpening(frame.doc);

    expect(leaf.size.x).toBeCloseTo(opening.width, 2);
    expect(leaf.size.y).toBeCloseTo(opening.height, 2);
    expect(leaf.size.z).toBeCloseTo(0.06, 2);

    // Fits inside an adjacent wall-2m both as a single leaf and as three parallel leaves with 1 cm gaps.
    const wall2 = await measureAsset("wall-2m");
    const wallCoreThickness = measureWallCoreThickness(wall2.doc);
    expect(leaf.size.x).toBeLessThan(wall2.size.x);
    expect(leaf.size.y).toBeLessThan(wall2.size.y);
    const threeLeafSpanZ = leaf.size.z * 3 + 0.01 * 2;
    expect(threeLeafSpanZ).toBeLessThan(wallCoreThickness);
    expect(threeLeafSpanZ).toBeLessThan(wall2.size.z);
  });
});

describe("handmade button, siren, and lamp models", () => {
  const GLOWING_SPECS = [
    {
      name: "button",
      minSize: { x: 0.18, y: 0.2, z: 0.08 },
      maxSize: { x: 0.4, y: 0.5, z: 0.25 },
      frontFacingGlow: true,
    },
    {
      name: "siren-model",
      minSize: { x: 0.2, y: 0.22, z: 0.2 },
      maxSize: { x: 0.45, y: 0.5, z: 0.45 },
      frontFacingGlow: false,
    },
    {
      name: "lamp",
      minSize: { x: 0.35, y: 0.15, z: 0.15 },
      maxSize: { x: 0.8, y: 0.4, z: 0.35 },
      frontFacingGlow: true,
    },
  ] as const;

  for (const spec of GLOWING_SPECS) {
    test(`${spec.name} passes checks, has realistic size, stands on origin, and has a distinct glowing area`, async () => {
      const { doc, size } = await expectValidHandmadeModel(spec.name);

      expect(size.x).toBeGreaterThanOrEqual(spec.minSize.x);
      expect(size.x).toBeLessThanOrEqual(spec.maxSize.x);
      expect(size.y).toBeGreaterThanOrEqual(spec.minSize.y);
      expect(size.y).toBeLessThanOrEqual(spec.maxSize.y);
      expect(size.z).toBeGreaterThanOrEqual(spec.minSize.z);
      expect(size.z).toBeLessThanOrEqual(spec.maxSize.z);

      const materials = listShownMaterials(doc);
      const glowing = materials.filter((mat) => isGlowingMaterial(mat));
      const nonGlowing = materials.filter((mat) => !isGlowingMaterial(mat));
      expect(glowing.length).toBeGreaterThanOrEqual(1);
      expect(nonGlowing.length).toBeGreaterThanOrEqual(1);

      for (const mat of glowing) {
        const ext = mat.getExtension<EmissiveStrength>(
          "KHR_materials_emissive_strength",
        );
        expect(ext?.getEmissiveStrength() ?? 0).toBeGreaterThan(1);
      }

      const glowBox = measureGlowingBounds(doc);
      expect(glowBox.isEmpty()).toBe(false);
      if (spec.frontFacingGlow) {
        expect(glowBox.getCenter(new Vector3()).z).toBeGreaterThan(0);
      } else {
        expect(glowBox.min.y).toBeGreaterThan(0.1);
        expect(glowBox.max.x).toBeGreaterThan(0.05);
        expect(glowBox.min.x).toBeLessThan(-0.05);
      }
    });
  }
});

describe("handmade-models script reproducibility", () => {
  const ALL_MODELS = [
    "wall-1m",
    "wall-2m",
    "wall-4m",
    "door-frame",
    "door-leaf",
    "button",
    "siren-model",
    "lamp",
  ] as const;

  test("running scripts/handmade-models.ts again reproduces byte-identical GLBs", () => {
    const workDir = mkdtempSync(join(tmpdir(), "k-bot-handmade-models-"));
    const outDir = join(workDir, "assets");
    const rawDir = join(workDir, "assets-raw");
    try {
      execFileSync(
        process.execPath,
        [
          "scripts/handmade-models.ts",
          `--out-dir=${outDir}`,
          `--raw-dir=${rawDir}`,
        ],
        { stdio: "pipe" },
      );

      for (const name of ALL_MODELS) {
        const committed = readFileSync(`assets/${name}/${name}.glb`);
        const regenerated = readFileSync(join(outDir, name, `${name}.glb`));
        expect(regenerated.equals(committed), `${name}.glb differs`).toBe(true);
      }
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);
});
