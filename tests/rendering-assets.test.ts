import { Mesh, MeshStandardMaterial } from "three";
import { afterEach, expect, test, vi } from "vitest";
import type { AssetEntry } from "../src/asset-catalog/types.ts";
import { loadMissionModels, loadModel } from "../src/rendering/assets.ts";

afterEach(() => {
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
