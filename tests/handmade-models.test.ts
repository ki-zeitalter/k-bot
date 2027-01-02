import { existsSync, readFileSync } from "node:fs";
import { Matrix4, Vector3 } from "three";
import { describe, expect, test } from "vitest";
import { checkModel } from "../scripts/assets/model-check.ts";
import { readFinishedModel } from "../scripts/assets/model-files.ts";
import { measure, sceneOf } from "../scripts/assets/model-geometry.ts";

interface AssetMetadata {
  readonly title: string;
  readonly kind: string;
  readonly origin: string;
  readonly author: string;
  readonly licence: string;
}

function readMetadata(name: string): AssetMetadata {
  return JSON.parse(
    readFileSync(`assets/${name}/asset.json`, "utf8"),
  ) as AssetMetadata;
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
