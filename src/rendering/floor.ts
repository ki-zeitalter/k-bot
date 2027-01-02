import {
  Group,
  InstancedMesh,
  MeshStandardMaterial,
  PlaneGeometry,
  type Texture,
  type TypedArray,
} from "three";
import {
  FLOOR_TYPES,
  isTileInBounds,
  resolveFloorType,
  type Bounds,
  type FloorType,
  type MissionFloor,
} from "../simulation/index.ts";

interface FloorMaterialLook {
  readonly roughness: number;
  readonly metalness: number;
  readonly fallbackColor: number;
}

const DEFAULT_LOOK: FloorMaterialLook = {
  roughness: 0.75,
  metalness: 0.2,
  fallbackColor: 0x5c636b,
};

const FLOOR_MATERIAL_LOOKS: Readonly<Record<string, FloorMaterialLook>> = {
  "metal-plate": {
    roughness: 0.72,
    metalness: 0.25,
    fallbackColor: 0x5c636b,
  },
  carpet: {
    roughness: 0.95,
    metalness: 0,
    fallbackColor: 0x5e544a,
  },
  grating: {
    roughness: 0.65,
    metalness: 0.35,
    fallbackColor: 0x3a4047,
  },
};

/** Quarter-turn cosine/sine around +Y: 0 -> +Z, 90 -> +X, 180 -> -Z, 270 -> -X. */
const QUARTER_COS = [1, 0, -1, 0] as const;
const QUARTER_SIN = [0, 1, 0, -1] as const;

const FLOOR_TYPE_INDEX: ReadonlyMap<string, number> = new Map(
  FLOOR_TYPES.map((type, index) => [type.id, index]),
);

export interface BuiltMissionFloor {
  readonly group: Group;
  readonly tileCount: number;
  readonly meshCount: number;
  /** Disposes the floor geometry, materials, and instanced meshes without disposing caller-owned textures. */
  dispose(): void;
}

function createFloorMaterial(
  floorType: FloorType,
  texture: Texture | undefined,
): MeshStandardMaterial {
  const look = FLOOR_MATERIAL_LOOKS[floorType.id] ?? DEFAULT_LOOK;
  return new MeshStandardMaterial({
    color: texture ? 0xffffff : look.fallbackColor,
    ...(texture ? { map: texture } : {}),
    roughness: look.roughness,
    metalness: look.metalness,
  });
}

function writeInstanceTransform(
  array: TypedArray,
  instanceIndex: number,
  x: number,
  z: number,
  quarterTurn: number,
): void {
  const q = quarterTurn & 3;
  const c = QUARTER_COS[q]!;
  const s = QUARTER_SIN[q]!;
  const offset = instanceIndex * 16;
  array[offset + 0] = c;
  array[offset + 1] = 0;
  array[offset + 2] = -s;
  array[offset + 3] = 0;
  array[offset + 4] = 0;
  array[offset + 5] = 1;
  array[offset + 6] = 0;
  array[offset + 7] = 0;
  array[offset + 8] = s;
  array[offset + 9] = 0;
  array[offset + 10] = c;
  array[offset + 11] = 0;
  array[offset + 12] = x + 0.5;
  array[offset + 13] = 0;
  array[offset + 14] = z + 0.5;
  array[offset + 15] = 1;
}

interface FloorTileGrid {
  readonly width: number;
  readonly depth: number;
  readonly totalTiles: number;
  readonly typeGrid: Uint8Array;
  readonly rotGrid: Uint8Array;
  readonly counts: Uint32Array;
}

function buildTileGrid(bounds: Bounds, floor: MissionFloor): FloorTileGrid {
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxZ - bounds.minZ;
  const totalTiles = width * depth;
  const baseType = resolveFloorType(floor.type);
  const baseIndex = FLOOR_TYPE_INDEX.get(baseType.id) ?? 0;

  const typeGrid = new Uint8Array(totalTiles);
  typeGrid.fill(baseIndex);
  const rotGrid = new Uint8Array(totalTiles);

  for (const tile of floor.tiles) {
    if (!isTileInBounds(tile, bounds)) continue;
    const resolved = resolveFloorType(tile.type, floor.type);
    const cellIndex = (tile.z - bounds.minZ) * width + (tile.x - bounds.minX);
    typeGrid[cellIndex] = FLOOR_TYPE_INDEX.get(resolved.id) ?? baseIndex;
    rotGrid[cellIndex] = (tile.rotation / 90) & 3;
  }

  const counts = new Uint32Array(FLOOR_TYPES.length);
  for (let i = 0; i < totalTiles; i++) {
    const typeIdx = typeGrid[i]!;
    counts[typeIdx] = (counts[typeIdx] ?? 0) + 1;
  }

  return { width, depth, totalTiles, typeGrid, rotGrid, counts };
}

function populateFloorMeshes(
  bounds: Bounds,
  grid: FloorTileGrid,
  meshes: readonly (InstancedMesh | undefined)[],
): InstancedMesh[] {
  const writeCursors = new Uint32Array(FLOOR_TYPES.length);
  for (let dz = 0; dz < grid.depth; dz++) {
    const worldZ = bounds.minZ + dz;
    const rowOffset = dz * grid.width;
    for (let dx = 0; dx < grid.width; dx++) {
      const cellIndex = rowOffset + dx;
      const typeIdx = grid.typeGrid[cellIndex]!;
      const mesh = meshes[typeIdx];
      if (!mesh) continue;
      const instanceIndex = writeCursors[typeIdx]!;
      writeCursors[typeIdx] = instanceIndex + 1;
      writeInstanceTransform(
        mesh.instanceMatrix.array,
        instanceIndex,
        bounds.minX + dx,
        worldZ,
        grid.rotGrid[cellIndex]!,
      );
    }
  }

  const activeMeshes: InstancedMesh[] = [];
  for (const mesh of meshes) {
    if (!mesh) continue;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    activeMeshes.push(mesh);
  }
  return activeMeshes;
}

/**
 * Builds the 1 m tiled floor within `bounds` using at most one `InstancedMesh` per Floor Type.
 * Tiles outside `bounds` are ignored, and missing Floor Types fall back to the Mission's basic
 * Floor Type or `metal-plate`.
 */
export function createMissionFloor(
  bounds: Bounds,
  floor: MissionFloor,
  textures: ReadonlyMap<string, Texture>,
): BuiltMissionFloor {
  const group = new Group();
  group.name = "mission-floor";

  if (bounds.maxX <= bounds.minX || bounds.maxZ <= bounds.minZ) {
    return { group, tileCount: 0, meshCount: 0, dispose() {} };
  }

  const grid = buildTileGrid(bounds, floor);
  const tileGeometry = new PlaneGeometry(1, 1);
  tileGeometry.rotateX(-Math.PI / 2);

  const meshes = FLOOR_TYPES.map((floorType, index) => {
    const count = grid.counts[index] ?? 0;
    if (count === 0) return undefined;
    const material = createFloorMaterial(
      floorType,
      textures.get(floorType.texture),
    );
    const mesh = new InstancedMesh(tileGeometry, material, count);
    mesh.name = `floor-${floorType.id}`;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);
    return mesh;
  });

  const activeMeshes = populateFloorMeshes(bounds, grid, meshes);

  let disposed = false;
  return {
    group,
    tileCount: grid.totalTiles,
    meshCount: activeMeshes.length,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const mesh of activeMeshes) {
        mesh.removeFromParent();
        if (Array.isArray(mesh.material)) {
          for (const mat of mesh.material) mat.dispose();
        } else {
          mesh.material.dispose();
        }
        mesh.dispose();
      }
      tileGeometry.dispose();
      group.removeFromParent();
    },
  };
}
