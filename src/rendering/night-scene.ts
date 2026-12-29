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
  type Material,
  type Object3D,
  type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GROUND_EXTENT } from "../simulation/index.ts";

/** The object's center can reach the edge of the ground, so the ground is drawn a little larger. */
const GROUND_MARGIN = 0.5;
/** Large enough that the camera never sees the end of the land around the ground. */
const LAND_SIZE = 140;

const LAMP_HEIGHT = 4.2;
const LAMP_PLACES = [
  { x: -3.2, z: 4 },
  { x: 8.5, z: -3 },
];

/** The ground at night: cold, weak light from the sky and warm pools of light under two lamps. */
export function createNightScene(renderer: WebGLRenderer): Scene {
  const scene = new Scene();
  scene.background = new Color(0x0b1016);

  // Something for metal to reflect.
  const environments = new PMREMGenerator(renderer);
  scene.environment = environments.fromScene(
    new RoomEnvironment(),
    0.04,
  ).texture;
  scene.environmentIntensity = 0.16;
  environments.dispose();

  const groundSize = 2 * (GROUND_EXTENT + GROUND_MARGIN);
  scene.add(
    new HemisphereLight(0x5f7f9f, 0x1a1410, 0.5),
    createMoon(),
    createFloor(LAND_SIZE, -0.06, { color: 0x3c342e, roughness: 1 }),
    createFloor(groundSize, 0, {
      color: 0x5a5d60,
      roughness: 0.75,
      metalness: 0.2,
    }),
  );
  for (const { x, z } of LAMP_PLACES) addLamp(scene, x, z);
  return scene;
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
  size: number,
  height: number,
  look: { color: number; roughness: number; metalness?: number },
): Mesh {
  const floor = new Mesh(
    new PlaneGeometry(size, size),
    new MeshStandardMaterial(look),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = height;
  floor.receiveShadow = true;
  return floor;
}

function addLamp(scene: Scene, x: number, z: number) {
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
  const add = (parent: Object3D, shape: BufferGeometry, look: Material) => {
    const part = new Mesh(shape, look);
    part.castShadow = true;
    part.receiveShadow = true;
    parent.add(part);
    return part;
  };
  add(
    scene,
    new CylinderGeometry(0.05, 0.08, LAMP_HEIGHT, 10),
    metal,
  ).position.set(x, LAMP_HEIGHT / 2, z);
  add(scene, new BoxGeometry(0.7, 0.1, 0.3), metal).position.set(
    x,
    LAMP_HEIGHT,
    z,
  );
  add(scene, new BoxGeometry(0.7, 0.07, 0.3), glow).position.set(
    x,
    LAMP_HEIGHT - 0.085,
    z,
  );

  const light = new SpotLight(0xffd9a8, 130, 16, 0.95, 0.6);
  light.position.set(x, LAMP_HEIGHT - 0.15, z);
  // Tilted towards the center of the ground.
  light.target.position.set(x * 0.6, 0, z * 0.6);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.bias = -0.001;
  scene.add(light, light.target);
}
