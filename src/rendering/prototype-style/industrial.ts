// PROTOTYPE, throwaway. Style B: realistic proportions, worn metal, textures, night with few strong lamps.
import {
  BoxGeometry,
  CanvasTexture,
  CapsuleGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  HemisphereLight,
  MeshStandardMaterial,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  RepeatWrapping,
  SphereGeometry,
  SpotLight,
  SRGBColorSpace,
  TorusGeometry,
  type Object3D,
  type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  group,
  LAYOUT,
  part,
  random,
  sceneWithSky,
  sunlight,
  type Actor,
  type Style,
} from "./shared.ts";

const next = random(11);

function texture(size: number, paint: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  paint(canvas.getContext("2d")!);
  const result = new CanvasTexture(canvas);
  result.wrapS = result.wrapT = RepeatWrapping;
  result.anisotropy = 8;
  return result;
}

/** Stains and scratches on a light base, multiplied with the material's color. */
function worn(size: number, panels: number, strength: number) {
  return texture(size, (c) => {
    c.fillStyle = "#e8e8e8";
    c.fillRect(0, 0, size, size);
    for (let i = 0; i < 260; i++) {
      const [x, y, r] = [next() * size, next() * size, (next() * size) / 4];
      const stain = c.createRadialGradient(x, y, 0, x, y, r);
      const shade = next() > 0.4 ? "30,24,18" : "255,250,240";
      stain.addColorStop(0, `rgba(${shade},${next() * strength * 0.3})`);
      stain.addColorStop(1, `rgba(${shade},0)`);
      c.fillStyle = stain;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 120; i++) {
      c.strokeStyle = `rgba(255,255,255,${next() * strength})`;
      const [x, y] = [next() * size, next() * size];
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (next() - 0.5) * 60, y + (next() - 0.5) * 30);
      c.stroke();
    }
    c.strokeStyle = "rgba(10,10,12,0.85)";
    c.lineWidth = size / 170;
    for (let i = 0; i < panels; i++)
      for (let n = 0; n < panels; n++)
        c.strokeRect(
          (i * size) / panels,
          (n * size) / panels,
          size / panels,
          size / panels,
        );
  });
}

function metal(
  color: number,
  roughness: number,
  metalness: number,
  panels = 0,
) {
  const surface = worn(512, panels, 0.35);
  const map = surface.clone();
  map.colorSpace = SRGBColorSpace;
  return new MeshStandardMaterial({
    color,
    roughness,
    metalness,
    map,
    bumpMap: surface,
    bumpScale: 1.5,
  });
}
const light = (color: number, strength: number) =>
  new MeshStandardMaterial({
    color: 0x000000,
    emissive: color,
    emissiveIntensity: strength,
  });

const box = (x: number, y: number, z: number, r = 0.04) =>
  new RoundedBoxGeometry(x, y, z, 3, r);

export function industrial(renderer: WebGLRenderer): Style {
  const HULL = metal(0x8d9298, 0.55, 0.6, 3);
  const DARK = metal(0x2a2d31, 0.5, 0.7);
  const ARMOR = metal(0x59616a, 0.38, 0.75);
  const PAINT = metal(0xa8642a, 0.6, 0.35, 1);
  const CLOTH = metal(0x4a4d3c, 0.95, 0);
  const RUBBER = metal(0x17181a, 0.9, 0);
  const STONE = metal(0x4b443e, 1, 0);
  const AMBER = light(0xff9a3c, 5);
  const CYAN = light(0x59d8ff, 5);
  const RED = light(0xff2a1a, 6);

  const scene = sceneWithSky(0x0b1016);
  scene.environment = new PMREMGenerator(renderer).fromScene(
    new RoomEnvironment(),
    0.04,
  ).texture;
  scene.environmentIntensity = 0.16;
  scene.add(new HemisphereLight(0x5f7f9f, 0x1a1410, 0.5));
  sunlight(scene, 0x8fb4e0, 0.9, [-12, 20, 6]);

  const dirt = metal(0x4a4038, 1, 0);
  dirt.map!.repeat.set(12, 12);
  dirt.bumpMap!.repeat.set(12, 12);
  part(
    scene,
    new PlaneGeometry(140, 140),
    dirt,
    [0, -0.06, 0],
    [-Math.PI / 2, 0, 0],
  );
  const pad = metal(0x6a6d70, 0.75, 0.2, 2);
  pad.map!.repeat.set(5, 5);
  pad.bumpMap!.repeat.set(5, 5);
  part(scene, new BoxGeometry(21, 0.1, 21), pad, [0, -0.05, 0]);
  for (const x of [-10.2, 10.2])
    part(scene, new BoxGeometry(0.15, 0.02, 21), PAINT, [x, 0.01, 0]);

  for (const [x, z, size] of LAYOUT.rocks) {
    part(
      scene,
      new DodecahedronGeometry(size, 2),
      STONE,
      [x, size * 0.2, z],
      [x, z, 0],
    ).scale.set(1.2, 0.8, 1);
    part(
      scene,
      new DodecahedronGeometry(size * 0.5, 2),
      STONE,
      [x + size, 0.1, z + 0.6],
      [z, x, 0],
    );
  }

  function figure(parent: Object3D, android: boolean): Actor {
    const root = group(parent);
    const suit = android ? ARMOR : CLOTH;
    const legs = [-0.11, 0.11].map((x) => {
      const leg = group(root, x, 0.93);
      part(leg, new CapsuleGeometry(0.075, 0.3, 6, 12), DARK, [0, -0.2, 0]);
      part(leg, box(0.17, 0.32, 0.19), suit, [0, -0.2, 0.015]);
      part(leg, new SphereGeometry(0.075, 12, 10), DARK, [0, -0.44, 0.02]);
      part(leg, new CapsuleGeometry(0.06, 0.3, 6, 12), DARK, [0, -0.65, 0]);
      part(leg, box(0.14, 0.3, 0.17), suit, [0, -0.64, 0.02]);
      part(leg, box(0.14, 0.1, 0.3), RUBBER, [0, -0.88, 0.05]);
      return leg;
    });
    part(root, box(0.33, 0.16, 0.22), DARK, [0, 0.98, 0]);
    part(root, new CapsuleGeometry(0.14, 0.14, 6, 14), DARK, [0, 1.13, 0]);
    part(root, box(0.44, 0.34, 0.27, 0.07), suit, [0, 1.35, 0]);
    part(root, box(0.3, 0.4, 0.14), android ? DARK : PAINT, [0, 1.3, -0.19]);
    const arms = [-0.28, 0.28].map((x) => {
      const arm = group(root, x, 1.45);
      part(arm, box(0.17, 0.15, 0.2, 0.06), suit, [Math.sign(x) * 0.02, 0, 0]);
      part(arm, new CapsuleGeometry(0.05, 0.22, 6, 10), DARK, [0, -0.18, 0]);
      part(arm, box(0.12, 0.3, 0.14), suit, [0, -0.43, 0.02]);
      if (android)
        part(
          arm,
          new CylinderGeometry(0.02, 0.02, 0.26, 8),
          DARK,
          [0, -0.45, 0.11],
        );
      part(arm, box(0.07, 0.12, 0.09, 0.03), RUBBER, [0, -0.64, 0.02]);
      return arm;
    });
    part(root, new CylinderGeometry(0.06, 0.07, 0.1, 12), DARK, [0, 1.56, 0]);
    part(root, new SphereGeometry(0.135, 24, 18), suit, [0, 1.7, 0]).scale.set(
      0.9,
      1.1,
      1.05,
    );
    part(
      root,
      box(0.19, android ? 0.045 : 0.12, 0.08, 0.02),
      android ? CYAN : DARK,
      [0, 1.71, 0.11],
    );
    if (android)
      part(root, box(0.03, 0.12, 0.01, 0.004), CYAN, [0.12, 1.38, 0.138]);
    return { root, legs, arms };
  }

  const habitat = group(scene, LAYOUT.habitat[0], 0, LAYOUT.habitat[1]);
  part(habitat, box(10, 3, 3, 0.15), HULL, [0, 1.5, -0.4]);
  for (const x of [-4.8, -2.4, 2.4, 4.8])
    part(habitat, box(0.25, 3.2, 3.2), DARK, [x, 1.6, -0.4]);
  part(habitat, box(2.3, 2.6, 0.5), DARK, [0, 1.3, 1.15]);
  for (const side of [-0.48, 0.48])
    part(habitat, box(0.92, 2.2, 0.1), PAINT, [side, 1.12, 1.42]);
  part(habitat, box(1.9, 0.07, 0.1, 0.02), AMBER, [0, 2.42, 1.42]);
  for (const x of [-3.6, 3.6]) {
    part(habitat, box(1.3, 0.5, 0.1), CYAN, [x, 1.8, 1.09]);
    part(habitat, box(1.5, 0.08, 0.2), DARK, [x, 2.12, 1.12]);
    part(habitat, box(0.05, 0.55, 0.14, 0.01), DARK, [x, 1.8, 1.12]);
  }
  for (const y of [0.35, 0.55, 0.75])
    for (const x of [-3.6, 3.6])
      part(
        habitat,
        new CylinderGeometry(0.06, 0.06, 2.2, 10),
        DARK,
        [x, y, 1.2],
        [0, 0, Math.PI / 2],
      );
  for (const x of [-3.5, 1.5, 3.4]) {
    part(habitat, box(1.1, 0.5, 1.1), DARK, [x, 3.25, -0.5]);
    part(
      habitat,
      new TorusGeometry(0.35, 0.05, 8, 24),
      HULL,
      [x, 3.52, -0.5],
      [Math.PI / 2, 0, 0],
    );
  }
  part(
    habitat,
    new CylinderGeometry(0.03, 0.05, 3, 8),
    DARK,
    [-1.2, 4.5, -0.8],
  );
  part(habitat, new SphereGeometry(0.07, 10, 8), RED, [-1.2, 6, -0.8]);
  const door = new PointLight(0xff9a3c, 25, 9);
  door.position.set(0, 2.2, 2.4);
  habitat.add(door);

  LAYOUT.crates.forEach(([x, z, turn], i) => {
    const crate = group(scene, x, i === 2 ? 1.02 : 0, z, turn);
    part(crate, box(1.15, 0.95, 1.05), i === 1 ? PAINT : HULL, [0, 0.5, 0]);
    for (const cx of [-0.52, 0.52])
      for (const cz of [-0.47, 0.47])
        part(crate, box(0.14, 1.02, 0.14), DARK, [cx, 0.51, cz]);
    part(crate, box(0.35, 0.1, 0.05, 0.01), DARK, [0, 0.62, 0.54]);
    part(crate, box(0.05, 0.05, 0.02, 0.005), AMBER, [0.32, 0.75, 0.53]);
  });

  const desk = group(scene, LAYOUT.console[0], 0, LAYOUT.console[1], -0.3);
  part(desk, box(1.2, 0.8, 0.5), DARK, [0, 0.4, 0]);
  part(desk, box(1.3, 0.08, 0.7), HULL, [0, 0.86, 0.08], [0.3, 0, 0]);
  part(desk, box(1.1, 0.6, 0.05), DARK, [0, 1.3, -0.15], [-0.15, 0, 0]);
  part(
    desk,
    box(1, 0.5, 0.02, 0.005),
    light(0x3bb0d8, 1.8),
    [0, 1.3, -0.115],
    [-0.15, 0, 0],
  );
  const screen = new PointLight(0x59d8ff, 5, 4);
  screen.position.set(0, 1.4, 0.7);
  desk.add(screen);

  const rover = group(scene, LAYOUT.rover[0], 0, LAYOUT.rover[1], -0.5);
  part(rover, box(1.7, 0.35, 3.4), DARK, [0, 0.72, 0]);
  part(rover, box(1.6, 0.8, 1.3, 0.12), HULL, [0, 1.3, 0.9]);
  part(rover, box(1.4, 0.4, 0.1), RUBBER, [0, 1.42, 1.54]);
  part(rover, box(1.55, 0.5, 1.8), PAINT, [0, 1.12, -0.75]);
  for (const x of [-0.95, 0.95])
    for (const z of [-1.2, 0, 1.2]) {
      part(
        rover,
        new CylinderGeometry(0.44, 0.44, 0.34, 24),
        RUBBER,
        [x, 0.44, z],
        [0, 0, Math.PI / 2],
      );
      part(
        rover,
        new CylinderGeometry(0.2, 0.2, 0.37, 12),
        HULL,
        [x, 0.44, z],
        [0, 0, Math.PI / 2],
      );
    }
  for (const x of [-0.55, 0.55])
    part(rover, box(0.28, 0.1, 0.05, 0.01), light(0xfff0d0, 6), [
      x,
      0.95,
      1.72,
    ]);

  for (const [x, z] of LAYOUT.lamps) {
    part(scene, new CylinderGeometry(0.05, 0.08, 4.2, 10), DARK, [x, 2.1, z]);
    part(scene, box(0.7, 0.1, 0.3), DARK, [x, 4.2, z]);
    part(scene, box(0.6, 0.03, 0.22, 0.01), light(0xffe2b8, 8), [x, 4.13, z]);
    const spot = new SpotLight(0xffd9a8, 130, 16, 0.95, 0.6);
    spot.position.set(x, 4.05, z);
    spot.target.position.set(x * 0.6, 0, z * 0.6);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.001;
    scene.add(spot, spot.target);
  }

  const human = figure(scene, false);
  human.root.position.set(LAYOUT.human[0], 0, LAYOUT.human[1]);
  human.root.rotation.y = 2.4;

  const drones = [0, 1].map(() => {
    const drone = group(scene);
    part(drone, box(0.26, 0.12, 0.34), DARK, [0, 0, 0]);
    for (const x of [-0.24, 0.24])
      for (const z of [-0.2, 0.2])
        part(
          drone,
          new TorusGeometry(0.12, 0.018, 8, 20),
          ARMOR,
          [x, 0.03, z],
          [Math.PI / 2, 0, 0],
        );
    part(drone, new SphereGeometry(0.045, 12, 8), RED, [0, -0.01, 0.17]);
    return drone;
  });
  return {
    scene,
    hero: figure(scene, true),
    drones,
    fog: [14, 55],
    exposure: 1.25,
    bloom: 0.35,
  };
}
