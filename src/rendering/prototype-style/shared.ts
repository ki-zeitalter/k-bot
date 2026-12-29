// PROTOTYPE, throwaway. Helpers and the common layout for the three styles.
import {
  Color,
  DirectionalLight,
  Fog,
  Group,
  Mesh,
  Object3D,
  Scene,
  type BufferGeometry,
  type Material,
} from "three";

/** A figure whose root stands on the ground and looks along +z. */
export interface Actor {
  root: Group;
  legs: Object3D[];
  arms: Object3D[];
}

export interface Style {
  scene: Scene;
  hero: Actor;
  drones: Object3D[];
  /** Fog distances, counted from the point the camera looks at. */
  fog: [near: number, far: number];
  exposure: number;
  bloom: number;
}

/** Same places in every style, so that only the look differs. */
export const LAYOUT = {
  habitat: [0, -8.5],
  crates: [
    [-6, -3, 0.2],
    [-4.7, -3.6, -0.1],
    [-5.5, -3.2, 0.5],
  ],
  console: [3.6, -4.2],
  rover: [6.5, 3.5],
  human: [2.2, -2.6],
  lamps: [
    [-3.2, 4],
    [8.5, -3],
  ],
  rocks: [
    [-8, 6, 1.5],
    [-9.3, 4.2, 0.9],
    [9.5, 8.5, 1.2],
    [-9, -7.5, 1.7],
  ],
} as const;

export function part(
  parent: Object3D,
  geometry: BufferGeometry,
  material: Material,
  [x, y, z]: readonly [number, number, number],
  [rx, ry, rz]: readonly [number, number, number] = [0, 0, 0],
): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

export function group(parent: Object3D, x = 0, y = 0, z = 0, ry = 0): Group {
  const result = new Group();
  result.position.set(x, y, z);
  result.rotation.y = ry;
  parent.add(result);
  return result;
}

export function sunlight(
  scene: Scene,
  color: number,
  intensity: number,
  position: [number, number, number],
) {
  const sun = new DirectionalLight(color, intensity);
  sun.position.set(...position);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, {
    left: -18,
    right: 18,
    top: 18,
    bottom: -18,
    near: 1,
    far: 70,
  });
  scene.add(sun);
}

export function sceneWithSky(color: number): Scene {
  const scene = new Scene();
  scene.background = new Color(color);
  scene.fog = new Fog(color);
  return scene;
}

/** Repeatable random numbers, so that every reload shows the same scene. */
export function random(seed: number) {
  let value = seed;
  return () => {
    value = (value * 16807) % 2147483647;
    return value / 2147483647;
  };
}
