import {
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Scene,
  Texture,
  Vector3,
} from "three";
import { expect, test } from "vitest";
import { createMissionFloor } from "../src/rendering/floor.ts";
import { createMissionLighting } from "../src/rendering/night-scene.ts";
import {
  DEFAULT_MISSION_LIGHT,
  type Bounds,
  type MissionFloor,
  type MissionLight,
} from "../src/simulation/index.ts";

function findFloorMesh(
  group: { readonly children: readonly unknown[] },
  floorTypeId: string,
): InstancedMesh | undefined {
  return group.children.find(
    (child): child is InstancedMesh =>
      child instanceof InstancedMesh && child.name === `floor-${floorTypeId}`,
  );
}

function readInstances(mesh: InstancedMesh): {
  readonly x: number;
  readonly z: number;
  readonly forwardX: number;
  readonly forwardZ: number;
}[] {
  const matrix = new Matrix4();
  const origin = new Vector3();
  const forward = new Vector3();
  const result = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    origin.set(0, 0, 0).applyMatrix4(matrix);
    // Tile local +Z direction after instance rotation (0 faces +Z, 90 faces +X).
    forward.set(0, 0, 1).transformDirection(matrix);
    result.push({
      x: Math.round(origin.x * 100) / 100,
      z: Math.round(origin.z * 100) / 100,
      forwardX: Math.round(forward.x),
      forwardZ: Math.round(forward.z),
    });
  }
  return result;
}

test("places all three Floor Types at the right 1 m tiles with 90-degree rotations and omits out-of-bounds tiles", () => {
  const bounds: Bounds = { minX: -1, minZ: 0, maxX: 2, maxZ: 2 };
  const floor: MissionFloor = {
    type: "metal-plate",
    tiles: [
      { x: -1, z: 0, type: "carpet", rotation: 0 },
      { x: 0, z: 0, type: "carpet", rotation: 90 },
      { x: 1, z: 0, type: "grating", rotation: 180 },
      { x: 1, z: 1, type: "grating", rotation: 270 },
      // Outside bounds: must not be rendered.
      { x: -2, z: 0, type: "grating", rotation: 0 },
      { x: 2, z: 0, type: "grating", rotation: 0 },
      { x: 0, z: 2, type: "carpet", rotation: 0 },
      { x: 0, z: -1, type: "carpet", rotation: 0 },
    ],
  };

  const metalTex = new Texture();
  const carpetTex = new Texture();
  const gratingTex = new Texture();
  const textures = new Map<string, Texture>([
    ["floor-metal-plate", metalTex],
    ["floor-carpet", carpetTex],
    ["floor-grating", gratingTex],
  ]);

  const built = createMissionFloor(bounds, floor, textures);
  expect(built.tileCount).toBe(6);
  expect(built.meshCount).toBe(3);

  const metalMesh = findFloorMesh(built.group, "metal-plate")!;
  const carpetMesh = findFloorMesh(built.group, "carpet")!;
  const gratingMesh = findFloorMesh(built.group, "grating")!;
  expect(metalMesh).toBeInstanceOf(InstancedMesh);
  expect(carpetMesh).toBeInstanceOf(InstancedMesh);
  expect(gratingMesh).toBeInstanceOf(InstancedMesh);

  expect(metalMesh.material).toBeInstanceOf(MeshStandardMaterial);
  expect(carpetMesh.material).toBeInstanceOf(MeshStandardMaterial);
  expect(gratingMesh.material).toBeInstanceOf(MeshStandardMaterial);
  if (
    metalMesh.material instanceof MeshStandardMaterial &&
    carpetMesh.material instanceof MeshStandardMaterial &&
    gratingMesh.material instanceof MeshStandardMaterial
  ) {
    expect(metalMesh.material.map).toBe(metalTex);
    expect(carpetMesh.material.map).toBe(carpetTex);
    expect(gratingMesh.material.map).toBe(gratingTex);
  }

  expect(readInstances(metalMesh)).toEqual([
    { x: -0.5, z: 1.5, forwardX: 0, forwardZ: 1 },
    { x: 0.5, z: 1.5, forwardX: 0, forwardZ: 1 },
  ]);
  expect(readInstances(carpetMesh)).toEqual([
    { x: -0.5, z: 0.5, forwardX: 0, forwardZ: 1 },
    { x: 0.5, z: 0.5, forwardX: 1, forwardZ: 0 },
  ]);
  expect(readInstances(gratingMesh)).toEqual([
    { x: 1.5, z: 0.5, forwardX: 0, forwardZ: -1 },
    { x: 1.5, z: 1.5, forwardX: -1, forwardZ: 0 },
  ]);

  // Disposing frees floor geometry and materials, but leaves caller-owned textures intact.
  let metalTexDisposed = 0;
  metalTex.addEventListener("dispose", () => {
    metalTexDisposed += 1;
  });
  let geoDisposed = 0;
  metalMesh.geometry.addEventListener("dispose", () => {
    geoDisposed += 1;
  });
  built.dispose();
  built.dispose();
  expect(geoDisposed).toBe(1);
  expect(metalTexDisposed).toBe(0);
});

test("falls back to the basic Floor Type of the Mission when a tile's Floor Type is missing, and to metal-plate when the basic Floor Type is missing", () => {
  const bounds: Bounds = { minX: 0, minZ: 0, maxX: 2, maxZ: 1 };
  const metalTex = new Texture();
  const carpetTex = new Texture();
  const textures = new Map<string, Texture>([
    ["floor-metal-plate", metalTex],
    ["floor-carpet", carpetTex],
  ]);

  // Known basic Floor Type (carpet), unknown tile Floor Type -> falls back to carpet.
  const fallbackToBasic = createMissionFloor(
    bounds,
    {
      type: "carpet",
      tiles: [{ x: 1, z: 0, type: "lava", rotation: 90 }],
    },
    textures,
  );
  expect(fallbackToBasic.meshCount).toBe(1);
  const carpetMesh = findFloorMesh(fallbackToBasic.group, "carpet")!;
  expect(carpetMesh.count).toBe(2);
  expect(readInstances(carpetMesh)).toEqual([
    { x: 0.5, z: 0.5, forwardX: 0, forwardZ: 1 },
    { x: 1.5, z: 0.5, forwardX: 1, forwardZ: 0 },
  ]);
  fallbackToBasic.dispose();

  // Unknown basic type -> falls back to metal-plate for both base and unknown tiles.
  const fallbackToMetal = createMissionFloor(
    bounds,
    {
      type: "obsidian",
      tiles: [{ x: 0, z: 0, type: "marble", rotation: 180 }],
    },
    textures,
  );
  expect(fallbackToMetal.meshCount).toBe(1);
  const metalMesh = findFloorMesh(fallbackToMetal.group, "metal-plate")!;
  expect(metalMesh.count).toBe(2);
  fallbackToMetal.dispose();
});

test("a 100 x 100 m floor draws all 10,000 tiles with at most one InstancedMesh per Floor Type", () => {
  const bounds: Bounds = { minX: 0, minZ: 0, maxX: 100, maxZ: 100 };
  const tiles = [];
  for (let x = 0; x < 100; x++) {
    tiles.push({ x, z: 0, type: "carpet", rotation: 90 as const });
    tiles.push({ x, z: 1, type: "grating", rotation: 180 as const });
  }
  const built = createMissionFloor(
    bounds,
    { type: "metal-plate", tiles },
    new Map(),
  );
  expect(built.tileCount).toBe(10_000);
  expect(built.meshCount).toBe(3);
  expect(built.group.children).toHaveLength(3);
  expect(findFloorMesh(built.group, "metal-plate")?.count).toBe(9_800);
  expect(findFloorMesh(built.group, "carpet")?.count).toBe(100);
  expect(findFloorMesh(built.group, "grating")?.count).toBe(100);
  built.dispose();
});

test("createMissionLighting applies surroundings and main light direction, color, strength, and defaults to today's night look", () => {
  const scene = new Scene();
  const lighting = createMissionLighting(scene);

  const hemisphere = scene.children.find(
    (c): c is HemisphereLight => c instanceof HemisphereLight,
  )!;
  const directional = scene.children.find(
    (c): c is DirectionalLight => c instanceof DirectionalLight,
  )!;
  expect(hemisphere).toBeInstanceOf(HemisphereLight);
  expect(directional).toBeInstanceOf(DirectionalLight);

  // Default night look.
  expect(hemisphere.color.getHex()).toBe(0x5f7f9f);
  expect(hemisphere.intensity).toBe(0.5);
  expect(directional.color.getHex()).toBe(0x8fb4e0);
  expect(directional.intensity).toBe(0.9);

  // Apply custom warm daylight Mission light.
  const customLight: MissionLight = {
    surroundings: { color: "#ffaa66", strength: 1.2 },
    main: {
      direction: { x: -1, y: -2, z: 1 },
      color: "#fff0dd",
      strength: 1.8,
    },
  };
  lighting.setGround({ minX: 0, minZ: 0, maxX: 20, maxZ: 10 });
  lighting.setLight(customLight);

  expect(hemisphere.color.getHex()).toBe(0xffaa66);
  expect(hemisphere.intensity).toBe(1.2);
  expect(directional.color.getHex()).toBe(0xfff0dd);
  expect(directional.intensity).toBe(1.8);

  // Vector from directional light position to target points in light.main.direction.
  const travel = directional.target.position
    .clone()
    .sub(directional.position)
    .normalize();
  const expectedDir = new Vector3(-1, -2, 1).normalize();
  expect(travel.x).toBeCloseTo(expectedDir.x, 5);
  expect(travel.y).toBeCloseTo(expectedDir.y, 5);
  expect(travel.z).toBeCloseTo(expectedDir.z, 5);

  // Zero direction vector falls back cleanly without NaN, and black surroundings disable IBL.
  lighting.setLight({
    surroundings: { color: "#000000", strength: 1 },
    main: {
      direction: { x: 0, y: 0, z: 0 },
      color: "#ffffff",
      strength: 0,
    },
  });
  expect(Number.isFinite(directional.position.x)).toBe(true);
  expect(Number.isFinite(directional.position.y)).toBe(true);
  expect(Number.isFinite(directional.position.z)).toBe(true);
  expect(scene.environmentIntensity).toBe(0);

  // Shadow frustum covers all corners of a 100 x 100 m floor under angled light.
  lighting.setGround({ minX: 0, minZ: 0, maxX: 100, maxZ: 100 });
  expect(directional.shadow.camera.right).toBeGreaterThanOrEqual(
    Math.hypot(50, 50),
  );
  expect(directional.shadow.camera.top).toBeGreaterThanOrEqual(
    Math.hypot(50, 50),
  );

  // Resetting to DEFAULT_MISSION_LIGHT restores today's night look.
  lighting.setLight(DEFAULT_MISSION_LIGHT);
  expect(hemisphere.color.getHex()).toBe(0x5f7f9f);
  expect(hemisphere.intensity).toBe(0.5);
  expect(directional.color.getHex()).toBe(0x8fb4e0);
  expect(directional.intensity).toBe(0.9);
  expect(scene.environmentIntensity).toBeCloseTo(0.16, 5);

  lighting.dispose();
  expect(scene.children).toHaveLength(0);
});
