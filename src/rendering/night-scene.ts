import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SpotLight,
  Vector3,
  type BufferGeometry,
  type Light,
  type Material,
  type Object3D,
  type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  DEFAULT_MISSION_LIGHT,
  type Bounds,
  type MissionLight,
  type Position,
} from "../simulation/index.ts";
import { disposeObjectGraph } from "./dispose.ts";

/** Large enough that the camera never sees the end of the land around the viewer ground. */
const LAND_SIZE = 140;

const DEFAULT_GROUND_COLOR = 0x1a1410;
const DEFAULT_ENVIRONMENT_INTENSITY = 0.16;

function linearLuminance(color: Color): number {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

const DEFAULT_SURROUNDINGS_LUMINANCE = linearLuminance(
  new Color(DEFAULT_MISSION_LIGHT.surroundings.color),
);

const LAMP_HEIGHT = 4.2;
const LAMP_PLACES = [
  { x: -3.2, z: 4 },
  { x: 8.5, z: -3 },
];

export interface NightSceneOptions {
  /** Whether to include the surrounding land and test lamps (used by the asset viewer). */
  readonly lamps?: boolean;
  /** Whether to include the default flat grey ground plane (used by the asset viewer). */
  readonly defaultFloor?: boolean;
}

export interface MissionLighting {
  /** Updates the shadow frustum and light center for these Mission bounds. */
  setGround(bounds: Bounds): void;
  /** Applies a Mission's surroundings and main directional light. */
  setLight(light: MissionLight): void;
  /** Removes and disposes the lights added to the scene. */
  dispose(): void;
}

export interface NightScene {
  readonly scene: Scene;
  /** Resizes and repositions the ground floor and shadow area to cover these Mission bounds. */
  setGround(bounds: Bounds): void;
  /** Applies a Mission's surroundings and main directional light. */
  setLight(light: MissionLight): void;
  /** Releases the PMREM environment target, lights, and scene geometries and materials. */
  dispose(): void;
}

function normalizeDirection(direction: Position): Vector3 {
  const vec = new Vector3(direction.x, direction.y, direction.z);
  if (vec.lengthSq() > 0) return vec.normalize();
  const fallback = DEFAULT_MISSION_LIGHT.main.direction;
  return new Vector3(fallback.x, fallback.y, fallback.z).normalize();
}

/** Owns the surroundings hemisphere light and main directional shadow-casting light on `scene`. */
export function createMissionLighting(scene: Scene): MissionLighting {
  const hemisphere = new HemisphereLight(
    DEFAULT_MISSION_LIGHT.surroundings.color,
    DEFAULT_GROUND_COLOR,
    DEFAULT_MISSION_LIGHT.surroundings.strength,
  );
  const mainLight = createMainLight();
  scene.environmentIntensity = DEFAULT_ENVIRONMENT_INTENSITY;
  scene.add(hemisphere, mainLight, mainLight.target);

  let currentBounds: Bounds = { minX: -10, minZ: -10, maxX: 10, maxZ: 10 };
  let currentLight: MissionLight = DEFAULT_MISSION_LIGHT;
  let disposed = false;

  function updateDirectionalTransform(): void {
    const width = currentBounds.maxX - currentBounds.minX;
    const depth = currentBounds.maxZ - currentBounds.minZ;
    const centerX = (currentBounds.minX + currentBounds.maxX) / 2;
    const centerZ = (currentBounds.minZ + currentBounds.maxZ) / 2;
    const shadowExtent = Math.max(18, Math.hypot(width / 2, depth / 2) + 4);
    const dir = normalizeDirection(currentLight.main.direction);
    const lightDistance = Math.max(24, shadowExtent * 1.5);

    mainLight.position.set(
      centerX - dir.x * lightDistance,
      -dir.y * lightDistance,
      centerZ - dir.z * lightDistance,
    );
    mainLight.target.position.set(centerX, 0, centerZ);
    mainLight.target.updateMatrixWorld();
    Object.assign(mainLight.shadow.camera, {
      left: -shadowExtent,
      right: shadowExtent,
      top: shadowExtent,
      bottom: -shadowExtent,
      near: 1,
      far: lightDistance + shadowExtent * 2 + 30,
    });
    mainLight.shadow.camera.updateProjectionMatrix();
  }

  return {
    setGround(bounds) {
      if (disposed) return;
      currentBounds = bounds;
      updateDirectionalTransform();
    },
    setLight(light) {
      if (disposed) return;
      currentLight = light;
      hemisphere.color.set(light.surroundings.color);
      if (
        light.surroundings.color.toLowerCase() ===
        DEFAULT_MISSION_LIGHT.surroundings.color
      ) {
        hemisphere.groundColor.setHex(DEFAULT_GROUND_COLOR);
      } else {
        hemisphere.groundColor.copy(hemisphere.color).multiplyScalar(0.3);
      }
      hemisphere.intensity = light.surroundings.strength;

      const colorFactor =
        DEFAULT_SURROUNDINGS_LUMINANCE > 0
          ? linearLuminance(hemisphere.color) / DEFAULT_SURROUNDINGS_LUMINANCE
          : 1;
      const strengthFactor =
        light.surroundings.strength /
        DEFAULT_MISSION_LIGHT.surroundings.strength;
      scene.environmentIntensity =
        DEFAULT_ENVIRONMENT_INTENSITY *
        Math.min(2, strengthFactor * colorFactor);

      mainLight.color.set(light.main.color);
      mainLight.intensity = light.main.strength;
      updateDirectionalTransform();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hemisphere.dispose();
      mainLight.dispose();
      hemisphere.removeFromParent();
      mainLight.removeFromParent();
      mainLight.target.removeFromParent();
    },
  };
}

/** The ground at night: cold, weak light from the sky, optionally with warm pools of light under two lamps. */
export function createNightScene(
  renderer: WebGLRenderer,
  groundSize: number,
  options: NightSceneOptions = {},
): NightScene {
  const { lamps = true, defaultFloor = true } = options;
  const scene = new Scene();
  scene.background = new Color(0x0b1016);

  // Something for metal to reflect.
  const environments = new PMREMGenerator(renderer);
  const roomEnvironment = new RoomEnvironment();
  const environmentTarget = environments.fromScene(roomEnvironment, 0.04);
  scene.environment = environmentTarget.texture;
  roomEnvironment.dispose();
  environments.dispose();

  const lighting = createMissionLighting(scene);
  const ownedObjects: Object3D[] = [];
  const ownedLights: Light[] = [];

  const floor = defaultFloor
    ? createFloor(groundSize, groundSize, 0, {
        color: 0x5a5d60,
        roughness: 0.75,
        metalness: 0.2,
      })
    : undefined;
  if (floor) {
    scene.add(floor);
    ownedObjects.push(floor);
  }

  if (lamps) {
    const land = createFloor(LAND_SIZE, LAND_SIZE, -0.06, {
      color: 0x3c342e,
      roughness: 1,
    });
    scene.add(land);
    ownedObjects.push(land);
    for (const { x, z } of LAMP_PLACES) {
      const lamp = addLamp(scene, x, z);
      ownedObjects.push(...lamp.objects);
      ownedLights.push(lamp.light);
    }
  }

  let disposed = false;

  return {
    scene,
    setGround(bounds) {
      if (disposed) return;
      if (floor) {
        const width = bounds.maxX - bounds.minX;
        const depth = bounds.maxZ - bounds.minZ;
        const centerX = (bounds.minX + bounds.maxX) / 2;
        const centerZ = (bounds.minZ + bounds.maxZ) / 2;

        floor.geometry.dispose();
        floor.geometry = new PlaneGeometry(width, depth);
        floor.position.set(centerX, 0, centerZ);
      }
      lighting.setGround(bounds);
    },
    setLight(light) {
      if (disposed) return;
      lighting.setLight(light);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.environment = null;
      environmentTarget.dispose();
      lighting.dispose();
      disposeObjectGraph(ownedObjects);
      for (const light of ownedLights) {
        light.dispose();
      }
      for (const object of ownedObjects) {
        object.removeFromParent();
      }
    },
  };
}

function createMainLight(): DirectionalLight {
  const mainLight = new DirectionalLight(
    DEFAULT_MISSION_LIGHT.main.color,
    DEFAULT_MISSION_LIGHT.main.strength,
  );
  const { direction } = DEFAULT_MISSION_LIGHT.main;
  mainLight.position.set(-direction.x, -direction.y, -direction.z);
  mainLight.castShadow = true;
  mainLight.shadow.mapSize.set(2048, 2048);
  mainLight.shadow.bias = -0.0005;
  mainLight.shadow.normalBias = 0.03;
  // The area with shadows, which covers the whole ground.
  Object.assign(mainLight.shadow.camera, {
    left: -18,
    right: 18,
    top: 18,
    bottom: -18,
    near: 1,
    far: 70,
  });
  return mainLight;
}

function createFloor(
  width: number,
  depth: number,
  height: number,
  look: { color: number; roughness: number; metalness?: number },
): Mesh {
  const floor = new Mesh(
    new PlaneGeometry(width, depth),
    new MeshStandardMaterial(look),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = height;
  floor.receiveShadow = true;
  return floor;
}

function addLamp(
  scene: Scene,
  x: number,
  z: number,
): { readonly objects: readonly Object3D[]; readonly light: SpotLight } {
  const metal = new MeshStandardMaterial({
    color: 0x2a2d31,
    roughness: 0.5,
    metalness: 0.7,
  });
  // Brighter than white, so that bloom makes it glow.
  const glow = new MeshStandardMaterial({
    color: 0x000000,
    emissive: 0xffe2b8,
    emissiveIntensity: 8,
  });
  const parts: [BufferGeometry, Material, number][] = [
    [new CylinderGeometry(0.05, 0.08, LAMP_HEIGHT, 10), metal, LAMP_HEIGHT / 2],
    [new BoxGeometry(0.7, 0.1, 0.3), metal, LAMP_HEIGHT],
    [new BoxGeometry(0.7, 0.07, 0.3), glow, LAMP_HEIGHT - 0.085],
  ];
  const objects: Object3D[] = [];
  for (const [shape, look, height] of parts) {
    const part = new Mesh(shape, look);
    part.position.set(x, height, z);
    part.castShadow = true;
    part.receiveShadow = true;
    scene.add(part);
    objects.push(part);
  }

  const light = new SpotLight(0xffd9a8, 130, 16, 0.95, 0.6);
  light.position.set(x, LAMP_HEIGHT - 0.15, z);
  // Tilted towards the center of the ground.
  light.target.position.set(x * 0.6, 0, z * 0.6);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.bias = -0.001;
  scene.add(light, light.target);
  objects.push(light, light.target);
  return { objects, light };
}
