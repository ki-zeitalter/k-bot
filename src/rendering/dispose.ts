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

/** Disposes geometries, materials, textures, and skeletons across one or more Object3D trees. */
export function disposeObjectGraph(roots: Object3D | Iterable<Object3D>): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const skeletons = new Set<Skeleton>();

  const rootList = Symbol.iterator in roots ? roots : [roots];
  for (const root of rootList) {
    root.traverse((node) => {
      if (node instanceof SkinnedMesh && node.skeleton) {
        skeletons.add(node.skeleton);
      }
      if (
        node instanceof Mesh ||
        node instanceof Line ||
        node instanceof Points
      ) {
        if (node.geometry instanceof BufferGeometry) {
          geometries.add(node.geometry);
        }
        const nodeMaterials: readonly unknown[] = Array.isArray(node.material)
          ? node.material
          : [node.material];
        for (const material of nodeMaterials) {
          if (!(material instanceof Material)) continue;
          materials.add(material);
          for (const value of Object.values(material)) {
            if (value instanceof Texture) textures.add(value);
          }
        }
      }
    });
  }

  for (const skeleton of skeletons) skeleton.dispose();
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}
