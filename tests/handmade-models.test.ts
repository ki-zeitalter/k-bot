import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

async function measureAsset(name: string) {
  const path = `assets/${name}/${name}.glb`;
  const doc = await readFinishedModel(path);
  const box = measure(doc);
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  return { doc, box, size, center };
}

/** Lists all world-space vertex positions of the default scene of a prepared GLB. */
function listWorldVertices(
  doc: Awaited<ReturnType<typeof readFinishedModel>>,
): Vector3[] {
  const vertices: Vector3[] = [];
  sceneOf(doc)?.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const matrix = new Matrix4().fromArray(node.getWorldMatrix());
    for (const primitive of mesh.listPrimitives()) {
      const positions = primitive.getAttribute("POSITION");
      if (!positions) continue;
      for (let i = 0; i < positions.getCount(); i++) {
        const [x = 0, y = 0, z = 0] = positions.getElement(i, []);
        vertices.push(new Vector3(x, y, z).applyMatrix4(matrix));
      }
    }
  });
  return vertices;
}

/**
 * Computes the bounding box of all vertices lying on the outer X end face (`x ≈ targetX`).
 * Used to verify that adjacent walls meet flush from floor to top across their full thickness.
 */
function measureEndFace(
  doc: Awaited<ReturnType<typeof readFinishedModel>>,
  targetX: number,
  tolerance = 0.005,
): { minY: number; maxY: number; minZ: number; maxZ: number; count: number } {
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let count = 0;

  for (const v of listWorldVertices(doc)) {
    if (Math.abs(v.x - targetX) <= tolerance) {
      minY = Math.min(minY, v.y);
      maxY = Math.max(maxY, v.y);
      minZ = Math.min(minZ, v.z);
      maxZ = Math.max(maxZ, v.z);
      count += 1;
    }
  }
  return { minY, maxY, minZ, maxZ, count };
}

describe("handmade wall models", () => {
  const WALL_SPECS = [
    { name: "wall-1m", length: 1.0 },
    { name: "wall-2m", length: 2.0 },
    { name: "wall-4m", length: 4.0 },
  ] as const;

  for (const { name, length } of WALL_SPECS) {
    test(`${name} has handmade metadata, passes model checks, stands on origin, and fits end-to-end without gaps`, async () => {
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

      const { doc, box, size, center } = await measureAsset(name);
      expect(size.x).toBeCloseTo(length, 2);
      expect(size.y).toBeCloseTo(3.0, 2);
      expect(size.z).toBeCloseTo(0.3, 2);
      expect(center.x).toBeCloseTo(0, 2);
      expect(box.min.y).toBeCloseTo(0, 2);
      expect(center.z).toBeCloseTo(0, 2);

      // Both end faces span the full height (0..3 m) and full thickness (-0.15..+0.15 m) so adjacent walls meet flush.
      for (const endX of [-length / 2, length / 2]) {
        const face = measureEndFace(doc, endX);
        expect(face.count).toBeGreaterThan(0);
        expect(face.minY).toBeCloseTo(0, 2);
        expect(face.maxY).toBeCloseTo(3.0, 2);
        expect(face.minZ).toBeCloseTo(-0.15, 2);
        expect(face.maxZ).toBeCloseTo(0.15, 2);
      }
    });
  }
});

describe("handmade door frame and door leaf models", () => {
  test("door-frame passes checks, matches wall profile, and leaves a clear opening larger than the android", async () => {
    const glbPath = "assets/door-frame/door-frame.glb";
    expect(existsSync(glbPath)).toBe(true);

    const meta = readMetadata("door-frame");
    expect(meta.kind).toBe("model");
    expect(meta.origin).toBe("handmade");
    expect(meta.author).toBe("ki-zeitalter");

    const report = await checkModel(glbPath);
    expect(report.problems).toEqual([]);
    expect(report.limits.triangles).toEqual([]);
    expect(report.limits["texture size"]).toEqual([]);
    expect(report.warnings).toEqual([]);

    const { doc, box, size, center } = await measureAsset("door-frame");
    expect(size.x).toBeCloseTo(2.0, 2);
    expect(size.y).toBeCloseTo(3.0, 2);
    expect(size.z).toBeCloseTo(0.3, 2);
    expect(center.x).toBeCloseTo(0, 2);
    expect(box.min.y).toBeCloseTo(0, 2);
    expect(center.z).toBeCloseTo(0, 2);

    // Flush outer edges so walls meet the door frame without gaps.
    for (const endX of [-1.0, 1.0]) {
      const face = measureEndFace(doc, endX);
      expect(face.count).toBeGreaterThan(0);
      expect(face.minY).toBeCloseTo(0, 2);
      expect(face.maxY).toBeCloseTo(3.0, 2);
      expect(face.minZ).toBeCloseTo(-0.15, 2);
      expect(face.maxZ).toBeCloseTo(0.15, 2);
    }

    // No geometry blocks the clear 1.60 m × 2.30 m passage (above the low 1.5 cm floor guide rails).
    const blockingVertices = listWorldVertices(doc).filter(
      (v) => Math.abs(v.x) < 0.79 && v.y > 0.02 && v.y < 2.29,
    );
    expect(blockingVertices).toEqual([]);

    // The actual android model fits cleanly through the 1.60 m × 2.30 m clear opening.
    const android = await measureAsset("android");
    expect(1.6).toBeGreaterThan(android.size.x + 0.3);
    expect(2.3).toBeGreaterThan(android.size.y + 0.3);
  });

  test("door-leaf fits its frame and disappears into an adjacent wall for both single-leaf and three-leaf doors", async () => {
    const glbPath = "assets/door-leaf/door-leaf.glb";
    expect(existsSync(glbPath)).toBe(true);

    const meta = readMetadata("door-leaf");
    expect(meta.kind).toBe("model");
    expect(meta.origin).toBe("handmade");
    expect(meta.author).toBe("ki-zeitalter");

    const report = await checkModel(glbPath);
    expect(report.problems).toEqual([]);
    expect(report.limits.triangles).toEqual([]);
    expect(report.limits["texture size"]).toEqual([]);
    expect(report.warnings).toEqual([]);

    const { box, size, center } = await measureAsset("door-leaf");
    expect(size.x).toBeCloseTo(1.6, 2);
    expect(size.y).toBeCloseTo(2.3, 2);
    expect(size.z).toBeCloseTo(0.06, 2);
    expect(center.x).toBeCloseTo(0, 2);
    expect(box.min.y).toBeCloseTo(0, 2);
    expect(center.z).toBeCloseTo(0, 2);

    // Fits inside adjacent wall-2m (height 3.0 m, width 2.0 m, core thickness 0.26 m)
    // both as a single leaf and as three stacked leaves with 1 cm separation (0.20 m total).
    const wall2 = await measureAsset("wall-2m");
    expect(size.x).toBeLessThan(wall2.size.x);
    expect(size.y).toBeLessThan(wall2.size.y);
    const threeLeafSpanZ = size.z * 3 + 0.01 * 2;
    expect(threeLeafSpanZ).toBeLessThan(0.26);
    expect(threeLeafSpanZ).toBeLessThan(wall2.size.z);
  });
});

function measureGlowingBounds(
  doc: Awaited<ReturnType<typeof readFinishedModel>>,
): Box3 {
  const box = new Box3();
  sceneOf(doc)?.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const matrix = new Matrix4().fromArray(node.getWorldMatrix());
    for (const primitive of mesh.listPrimitives()) {
      const material = primitive.getMaterial();
      if (!material) continue;
      const isGlowing =
        material.getEmissiveTexture() !== null ||
        material.getEmissiveFactor().some((c) => c > 0);
      if (!isGlowing) continue;
      const positions = primitive.getAttribute("POSITION");
      if (!positions) continue;
      for (let i = 0; i < positions.getCount(); i++) {
        const [x = 0, y = 0, z = 0] = positions.getElement(i, []);
        box.expandByPoint(new Vector3(x, y, z).applyMatrix4(matrix));
      }
    }
  });
  return box;
}

describe("handmade button, siren, and lamp models", () => {
  const GLOWING_SPECS = [
    {
      name: "button",
      size: { x: 0.26, y: 0.34, z: 0.14 },
      frontFacingGlow: true,
    },
    {
      name: "siren-model",
      size: { x: 0.28, y: 0.34, z: 0.3 },
      frontFacingGlow: false,
    },
    {
      name: "lamp",
      size: { x: 0.56, y: 0.24, z: 0.22 },
      frontFacingGlow: true,
    },
  ] as const;

  for (const spec of GLOWING_SPECS) {
    test(`${spec.name} passes checks, stands on origin, and has a distinct glowing area`, async () => {
      const glbPath = `assets/${spec.name}/${spec.name}.glb`;
      expect(existsSync(glbPath)).toBe(true);

      const meta = readMetadata(spec.name);
      expect(meta.kind).toBe("model");
      expect(meta.origin).toBe("handmade");
      expect(meta.author).toBe("ki-zeitalter");

      const report = await checkModel(glbPath);
      expect(report.problems).toEqual([]);
      expect(report.limits.triangles).toEqual([]);
      expect(report.limits["texture size"]).toEqual([]);
      expect(report.warnings).toEqual([]);

      const { doc, box, size, center } = await measureAsset(spec.name);
      expect(size.x).toBeCloseTo(spec.size.x, 2);
      expect(size.y).toBeCloseTo(spec.size.y, 2);
      expect(size.z).toBeCloseTo(spec.size.z, 2);
      expect(center.x).toBeCloseTo(0, 2);
      expect(box.min.y).toBeCloseTo(0, 2);
      expect(center.z).toBeCloseTo(0, 2);

      const materials = listShownMaterials(doc);
      const glowing = materials.filter(
        (m) =>
          m.getEmissiveTexture() !== null ||
          m.getEmissiveFactor().some((c) => c > 0),
      );
      const nonGlowing = materials.filter((m) => !glowing.includes(m));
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
        // Siren dome sits elevated above its mounting base and wraps around all sides.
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
