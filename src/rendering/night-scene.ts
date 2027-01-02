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
  type BufferGeometry,
  type Light,
  type Material,
  type Object3D,
  type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Bounds } from "../simulation/index.ts";
import { disposeObjectResources } from "./assets.ts";

/** Large enough that the camera never sees the end of the land around the viewer ground. */
const LAND_SIZE = 140;

const LAMP_HEIGHT = 4.2;
const LAMP_PLACES = [
  { x: -3.2, z: 4 },
  { x: 8.5, z: -3 },
];

export interface NightSceneOptions {
  /** Whether to include the surrounding land and test lamps (used by the asset viewer). */
  readonly lamps?: boolean;
}

export interface NightScene {
  readonly scene: Scene;
  /** Resizes and repositions the ground floor and shadow area to cover these Mission bounds. */
  setGround(bounds: Bounds): void;
  /** Releases the PMREM environment target, lights, and scene geometries and materials. */
  dispose(): void;
}

/** The ground at night: cold, weak light from the sky, optionally with warm pools of light under two lamps. */
export function createNightScene(
  renderer: WebGLRenderer,
  groundSize: number,
  options: NightSceneOptions = {},
): NightScene {
  const { lamps = true } = options;
  const scene = new Scene();
  scene.background = new Color(0x0b1016);

  // Something for metal to reflect.
  const environments = new PMREMGenerator(renderer);
  const roomEnvironment = new RoomEnvironment();
  const environmentTarget = environments.fromScene(roomEnvironment, 0.04);
  scene.environment = environmentTarget.texture;
  scene.environmentIntensity = 0.16;
  roomEnvironment.dispose();
  environments.dispose();

  const hemisphere = new HemisphereLight(0x5f7f9f, 0x1a1410, 0.5);
  const moon = createMoon();
  const floor = createFloor(groundSize, groundSize, 0, {
    color: 0x5a5d60,
    roughness: 0.75,
    metalness: 0.2,
  });

  const ownedObjects: Object3D[] = [hemisphere, moon, moon.target, floor];
  const ownedLights: Light[] = [hemisphere, moon];
  scene.add(hemisphere, moon, moon.target, floor);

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
      const width = bounds.maxX - bounds.minX;
      const depth = bounds.maxZ - bounds.minZ;
      const centerX = (bounds.minX + bounds.maxX) / 2;
      const centerZ = (bounds.minZ + bounds.maxZ) / 2;

      floor.geometry.dispose();
      floor.geometry = new PlaneGeometry(width, depth);
      floor.position.set(centerX, 0, centerZ);

      const shadowExtent = Math.max(18, width / 2 + 4, depth / 2 + 4);
      moon.position.set(centerX - 12, 20, centerZ + 6);
      moon.target.position.set(centerX, 0, centerZ);
      moon.target.updateMatrixWorld();
      Object.assign(moon.shadow.camera, {
        left: -shadowExtent,
        right: shadowExtent,
        top: shadowExtent,
        bottom: -shadowExtent,
        near: 1,
        far: shadowExtent * 4 + 30,
      });
      moon.shadow.camera.updateProjectionMatrix();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.environment = null;
      environmentTarget.dispose();
      disposeObjectResources(ownedObjects);
      for (const light of ownedLights) {
        light.dispose();
      }
      for (const object of ownedObjects) {
        object.removeFromParent();
      }
    },
  };
}

function createMoon(): DirectionalLight {
  const moon = new DirectionalLight(0x8fb4e0, 0.9);
  moon.position.set(-12, 20, 6);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  moon.shadow.bias = -0.0005;
  moon.shadow.normalBias = 0.03;
  // The area with shadows, which covers the whole ground.
  Object.assign(moon.shadow.camera, {
    left: -18,
    right: 18,
    top: 18,
    bottom: -18,
    near: 1,
    far: 70,
  });
  return moon;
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
