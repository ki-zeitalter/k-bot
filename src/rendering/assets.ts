import {
  BoxGeometry,
  BufferGeometry,
  Group,
  Line,
  Material,
  Mesh,
  MeshStandardMaterial,
  Points,
  SkinnedMesh,
  Texture,
  type AnimationClip,
  type Object3D,
} from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { AssetEntry } from "../asset-catalog/types.ts";
import type { LogEntry } from "../simulation/index.ts";

const PLACEHOLDER_WIDTH = 0.8;
const PLACEHOLDER_HEIGHT = 1.85;
const PLACEHOLDER_COLOR = 0xff00ff;

export interface LoadedModel {
  readonly object: Object3D;
  readonly clips: readonly AnimationClip[];
}

export interface LoadedMissionModels {
  readonly models: ReadonlyMap<string, LoadedModel>;
  readonly log: readonly LogEntry[];
  /** Releases geometries, materials, textures, and skeletons uploaded for these models. */
  dispose(): void;
}

/** Disposes geometries, materials, textures, and skeleton bone textures across one or more Object3D trees. */
export function disposeObjectResources(
  roots: Object3D | Iterable<Object3D>,
): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();

  const rootList = Symbol.iterator in roots ? roots : [roots];
  for (const root of rootList) {
    root.traverse((node) => {
      if (node instanceof SkinnedMesh) {
        node.skeleton.dispose();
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

  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}

export function createPlaceholderBox(): Object3D {
  const placeholder = new Group();
  const mesh = new Mesh(
    new BoxGeometry(PLACEHOLDER_WIDTH, PLACEHOLDER_HEIGHT, PLACEHOLDER_WIDTH),
    new MeshStandardMaterial({
      color: PLACEHOLDER_COLOR,
      emissive: PLACEHOLDER_COLOR,
      emissiveIntensity: 0.75,
    }),
  );
  mesh.position.y = PLACEHOLDER_HEIGHT / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  placeholder.add(mesh);
  return placeholder;
}

async function tryLoadModel(
  url: string,
  name: string,
  onError?: (message: string) => void,
): Promise<LoadedModel | undefined> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  try {
    const { scene, animations } = await loader.loadAsync(url);
    scene.traverse((object) => {
      if (object instanceof Mesh) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });
    return { object: scene, clips: animations };
  } catch (error) {
    const message = `Failed to load model "${name}" from ${url}`;
    console.error(`${message}:`, error);
    onError?.(message);
    return undefined;
  }
}

/** A model that fails to load becomes a conspicuous box, with an error in the console. */
export async function loadModel(
  url: string,
  name: string,
  onError?: (message: string) => void,
): Promise<LoadedModel> {
  return (
    (await tryLoadModel(url, name, onError)) ?? {
      object: createPlaceholderBox(),
      clips: [],
    }
  );
}

/** Loads only the model Assets used by a Mission from the Asset catalog. */
export async function loadMissionModels(
  names: Iterable<string>,
  catalog: ReadonlyMap<string, AssetEntry>,
): Promise<LoadedMissionModels> {
  const uniqueNames = [...new Set(names)];
  const models = new Map<string, LoadedModel>();
  const log: LogEntry[] = [];
  await Promise.all(
    uniqueNames.map(async (name) => {
      const asset = catalog.get(name);
      if (asset?.kind !== "model") {
        const message = `Failed to load model "${name}": not found in asset catalog`;
        console.error(message);
        log.push({ step: 0, kind: "error", text: message });
        return;
      }
      const model = await tryLoadModel(asset.url, name, (message) => {
        log.push({ step: 0, kind: "error", text: message });
      });
      if (model) models.set(name, model);
    }),
  );
  let disposed = false;
  return {
    models,
    log,
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeObjectResources(
        [...models.values()].map((loaded) => loaded.object),
      );
    },
  };
}
