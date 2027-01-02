import { Document, NodeIO } from "@gltf-transform/core";
import {
  BoxGeometry,
  BufferGeometry,
  ClampToEdgeWrapping,
  Material,
  Mesh,
  MeshStandardMaterial,
  SkinnedMesh,
  SRGBColorSpace,
  Texture,
  TextureLoader,
} from "three";
import { afterEach, expect, test, vi } from "vitest";
import type { AssetEntry } from "../src/asset-catalog/types.ts";
import {
  createPlaceholderBox,
  disposeObjectGraph,
  loadMissionModels,
  loadMissionTextures,
  loadModel,
} from "../src/rendering/assets.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("loadMissionModels omits missing, non-model, and failed models from models while logging errors", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network error"));
  const catalog = new Map<string, AssetEntry>([
    [
      "landing",
      {
        name: "landing",
        kind: "sound",
        url: "https://assets.invalid/landing.mp3",
      },
    ],
    [
      "broken-crate",
      {
        name: "broken-crate",
        kind: "model",
        url: "https://assets.invalid/broken-crate.glb",
      },
    ],
  ]);

  const result = await loadMissionModels(
    ["no-such-model", "landing", "broken-crate", "no-such-model"],
    catalog,
  );

  expect(result.models.size).toBe(0);
  expect(result.models.has("no-such-model")).toBe(false);
  expect(result.models.has("landing")).toBe(false);
  expect(result.models.has("broken-crate")).toBe(false);

  expect(result.log).toHaveLength(3);
  expect(result.log.every((entry) => entry.kind === "error")).toBe(true);
  expect(result.log.some((entry) => entry.text.includes("no-such-model"))).toBe(
    true,
  );
  expect(result.log.some((entry) => entry.text.includes("landing"))).toBe(true);
  expect(result.log.some((entry) => entry.text.includes("broken-crate"))).toBe(
    true,
  );
  expect(consoleError).toHaveBeenCalledTimes(3);
});

test("loadModel still returns a magenta placeholder box on failure for the asset viewer", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network error"));
  const errors: string[] = [];

  const loaded = await loadModel(
    "https://assets.invalid/broken-crate.glb",
    "broken-crate",
    (message) => {
      errors.push(message);
    },
  );

  expect(loaded.clips).toEqual([]);
  const meshes: Mesh[] = [];
  loaded.object.traverse((node) => {
    if (node instanceof Mesh) meshes.push(node);
  });
  expect(meshes).toHaveLength(1);
  const material = meshes[0]?.material;
  expect(material).toBeInstanceOf(MeshStandardMaterial);
  if (material instanceof MeshStandardMaterial) {
    expect(material.color.getHex()).toBe(0xff00ff);
    expect(material.emissive.getHex()).toBe(0xff00ff);
    expect(material.emissiveIntensity).toBe(0.75);
  }
  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain("broken-crate");
  expect(consoleError).toHaveBeenCalledTimes(1);
});

async function makeTestGlb(meshCount: number): Promise<Uint8Array> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const sharedMaterial = doc.createMaterial("shared");
  const scene = doc.createScene("scene");

  for (let i = 0; i < meshCount; i++) {
    const position = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([i, 0, 0, i + 1, 0, 0, i, 1, 0]))
      .setBuffer(buffer);
    const primitive = doc
      .createPrimitive()
      .setAttribute("POSITION", position)
      .setMaterial(sharedMaterial);
    const mesh = doc.createMesh(`mesh-${i}`).addPrimitive(primitive);
    scene.addChild(doc.createNode(`node-${i}`).setMesh(mesh));
  }

  return new NodeIO().writeBinary(doc);
}

function collectMeshes(root: {
  traverse: (cb: (node: unknown) => void) => void;
}): Mesh[] {
  const meshes: Mesh[] = [];
  root.traverse((node) => {
    if (node instanceof Mesh) meshes.push(node);
  });
  return meshes;
}

function trackDisposeCounts(
  meshes: readonly Mesh[],
  textures: readonly Texture[],
): Map<object, number> {
  const allocations = new Set<BufferGeometry | Material | Texture>(textures);
  for (const mesh of meshes) {
    allocations.add(mesh.geometry);
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of list) allocations.add(mat);
  }

  const counts = new Map<object, number>();
  for (const allocation of allocations) {
    counts.set(allocation, 0);
    allocation.addEventListener("dispose", () => {
      counts.set(allocation, (counts.get(allocation) ?? 0) + 1);
    });
  }
  return counts;
}

function mockGlbFetch(payloads: ReadonlyMap<string, Uint8Array>): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const bytes = payloads.get(url);
    if (!bytes) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: { "content-type": "model/gltf-binary" },
    });
  });
}

test("LoadedMissionModels.dispose frees loaded geometries, materials, and textures once", async () => {
  vi.stubGlobal("ProgressEvent", Event);
  mockGlbFetch(
    new Map([
      ["https://assets.invalid/crate.glb", await makeTestGlb(2)],
      ["https://assets.invalid/beacon.glb", await makeTestGlb(1)],
    ]),
  );

  const catalog = new Map<string, AssetEntry>([
    [
      "crate",
      {
        name: "crate",
        kind: "model",
        url: "https://assets.invalid/crate.glb",
      },
    ],
    [
      "beacon",
      {
        name: "beacon",
        kind: "model",
        url: "https://assets.invalid/beacon.glb",
      },
    ],
  ]);

  const result = await loadMissionModels(["crate", "beacon"], catalog);
  expect(result.models.size).toBe(2);

  const crateMeshes = collectMeshes(result.models.get("crate")!.object);
  const beaconMeshes = collectMeshes(result.models.get("beacon")!.object);
  expect(crateMeshes).toHaveLength(2);
  expect(beaconMeshes).toHaveLength(1);

  const sharedTexture = new Texture();
  const emissiveTexture = new Texture();
  const crateMat = crateMeshes[0]!.material;
  const beaconMat = beaconMeshes[0]!.material;
  expect(crateMat).toBeInstanceOf(MeshStandardMaterial);
  expect(beaconMat).toBeInstanceOf(MeshStandardMaterial);
  if (
    crateMat instanceof MeshStandardMaterial &&
    beaconMat instanceof MeshStandardMaterial
  ) {
    crateMat.map = sharedTexture;
    crateMat.emissiveMap = emissiveTexture;
    beaconMat.map = sharedTexture;
  }

  const disposeCounts = trackDisposeCounts(
    [...crateMeshes, ...beaconMeshes],
    [sharedTexture, emissiveTexture],
  );

  result.dispose();
  for (const [allocation, count] of disposeCounts) {
    expect(count, `expected ${allocation.constructor.name} disposed once`).toBe(
      1,
    );
  }

  // Calling dispose again is a safe no-op.
  result.dispose();
  for (const count of disposeCounts.values()) {
    expect(count).toBe(1);
  }
});

test("disposeObjectGraph frees placeholder BoxGeometry and MeshStandardMaterial and handles unbound SkinnedMesh", () => {
  const placeholder = createPlaceholderBox();
  const meshes: Mesh[] = [];
  placeholder.traverse((node) => {
    if (node instanceof Mesh) meshes.push(node);
  });
  expect(meshes).toHaveLength(1);

  let geometryDisposed = 0;
  let materialDisposed = 0;
  meshes[0]!.geometry.addEventListener("dispose", () => {
    geometryDisposed += 1;
  });
  const material = meshes[0]!.material;
  expect(material).toBeInstanceOf(MeshStandardMaterial);
  if (material instanceof MeshStandardMaterial) {
    material.addEventListener("dispose", () => {
      materialDisposed += 1;
    });
  }

  disposeObjectGraph(placeholder);
  expect(geometryDisposed).toBe(1);
  expect(materialDisposed).toBe(1);

  // An unbound SkinnedMesh has no skeleton yet; disposal still frees its geometry and material.
  const unbound = new SkinnedMesh(
    new BoxGeometry(1, 1, 1),
    new MeshStandardMaterial(),
  );
  let unboundGeometryDisposed = 0;
  unbound.geometry.addEventListener("dispose", () => {
    unboundGeometryDisposed += 1;
  });
  disposeObjectGraph(unbound);
  expect(unboundGeometryDisposed).toBe(1);
});

test("loadMissionTextures omits missing and non-image textures while logging errors", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const catalog = new Map<string, AssetEntry>([
    [
      "landing",
      {
        name: "landing",
        kind: "sound",
        url: "https://assets.invalid/landing.mp3",
      },
    ],
  ]);

  const result = await loadMissionTextures(
    ["no-such-texture", "landing", "no-such-texture"],
    catalog,
  );

  expect(result.textures.size).toBe(0);
  expect(result.log).toHaveLength(2);
  expect(result.log.every((entry) => entry.kind === "error")).toBe(true);
  expect(
    result.log.some((entry) => entry.text.includes("no-such-texture")),
  ).toBe(true);
  expect(result.log.some((entry) => entry.text.includes("landing"))).toBe(true);
  expect(consoleError).toHaveBeenCalledTimes(2);
  result.dispose();
});

test("loadMissionTextures configures loaded textures, handles load failures, and disposes once", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const loadedTexture = new Texture();
  let disposeCount = 0;
  loadedTexture.addEventListener("dispose", () => {
    disposeCount += 1;
  });

  vi.spyOn(TextureLoader.prototype, "loadAsync").mockImplementation(
    async (url) => {
      if (url.includes("broken")) throw new Error("decode failed");
      return loadedTexture;
    },
  );

  const catalog = new Map<string, AssetEntry>([
    [
      "floor-metal-plate",
      {
        name: "floor-metal-plate",
        kind: "image",
        url: "https://assets.invalid/floor-metal-plate.webp",
      },
    ],
    [
      "broken-floor",
      {
        name: "broken-floor",
        kind: "image",
        url: "https://assets.invalid/broken-floor.webp",
      },
    ],
  ]);

  const result = await loadMissionTextures(
    ["floor-metal-plate", "broken-floor"],
    catalog,
  );

  expect(result.textures.size).toBe(1);
  const texture = result.textures.get("floor-metal-plate");
  expect(texture).toBe(loadedTexture);
  expect(texture?.colorSpace).toBe(SRGBColorSpace);
  expect(texture?.wrapS).toBe(ClampToEdgeWrapping);
  expect(texture?.wrapT).toBe(ClampToEdgeWrapping);
  expect(texture?.anisotropy).toBe(4);
  expect(result.log).toHaveLength(1);
  expect(result.log[0]?.kind).toBe("error");
  expect(result.log[0]?.text).toContain("broken-floor");
  expect(consoleError).toHaveBeenCalledTimes(1);

  result.dispose();
  result.dispose();
  expect(disposeCount).toBe(1);
});
