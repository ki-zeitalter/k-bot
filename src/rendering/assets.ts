import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  type AnimationClip,
  type Object3D,
} from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import androidModelUrl from "../../assets/android/android.glb?url&no-inline";

const PLACEHOLDER_WIDTH = 0.8;
const PLACEHOLDER_HEIGHT = 1.85;
const PLACEHOLDER_COLOR = 0xff00ff;

export interface LoadedModel {
  readonly object: Object3D;
  readonly clips: readonly AnimationClip[];
}

export interface LoadedAssets {
  readonly android: LoadedModel;
}

function createPlaceholderBox(): Object3D {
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

/** A model that fails to load becomes a conspicuous box, with an error in the console. */
export async function loadModel(
  url: string,
  name: string,
): Promise<LoadedModel> {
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
    console.error(`Failed to load model "${name}" from ${url}:`, error);
    return { object: createPlaceholderBox(), clips: [] };
  }
}

export async function loadAssets(): Promise<LoadedAssets> {
  return { android: await loadModel(androidModelUrl, "android") };
}
