import {
  BufferGeometry,
  Line,
  Material,
  Mesh,
  Points,
  SkinnedMesh,
  Texture,
  type Object3D,
  type Skeleton,
} from "three";

interface CollectedAllocations {
  readonly geometries: Set<BufferGeometry>;
  readonly materials: Set<Material>;
  readonly textures: Set<Texture>;
  readonly skeletons: Set<Skeleton>;
}

function collectMaterialAllocations(
  materialOrList: unknown,
  collected: CollectedAllocations,
): void {
  const list: readonly unknown[] = Array.isArray(materialOrList)
    ? materialOrList
    : [materialOrList];
  for (const material of list) {
    if (!(material instanceof Material)) continue;
    collected.materials.add(material);
    for (const value of Object.values(material)) {
      if (value instanceof Texture) collected.textures.add(value);
    }
  }
}

function collectNodeAllocations(
  node: Object3D,
  collected: CollectedAllocations,
): void {
  if (node instanceof SkinnedMesh && node.skeleton) {
    collected.skeletons.add(node.skeleton);
  }
  if (!(
    node instanceof Mesh ||
    node instanceof Line ||
    node instanceof Points
  )) {
    return;
  }
  if (node.geometry instanceof BufferGeometry) {
    collected.geometries.add(node.geometry);
  }
  collectMaterialAllocations(node.material, collected);
}

/** Disposes geometries, materials, textures, and skeletons across one or more Object3D trees. */
export function disposeObjectGraph(roots: Object3D | Iterable<Object3D>): void {
  const collected: CollectedAllocations = {
    geometries: new Set(),
    materials: new Set(),
    textures: new Set(),
    skeletons: new Set(),
  };

  const rootList = Symbol.iterator in roots ? roots : [roots];
  for (const root of rootList) {
    root.traverse((node) => collectNodeAllocations(node, collected));
  }

  for (const skeleton of collected.skeletons) skeleton.dispose();
  for (const texture of collected.textures) texture.dispose();
  for (const material of collected.materials) material.dispose();
  for (const geometry of collected.geometries) geometry.dispose();
}
