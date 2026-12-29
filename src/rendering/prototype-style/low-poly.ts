// PROTOTYPE, throwaway. Style A: chunky, faceted shapes, plain colors, warm daylight, no textures.
import {
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  HemisphereLight,
  IcosahedronGeometry,
  MeshStandardMaterial,
  PlaneGeometry,
  type Object3D,
} from "three";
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

const flat = (color: number, glow = 0) =>
  new MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: 0.9,
    emissive: color,
    emissiveIntensity: glow,
  });

const SAND = flat(0xe0a872);
const ROCK = flat(0xb5654a);
const WHITE = flat(0xf3ead9);
const TEAL = flat(0x2f8f8b);
const NAVY = flat(0x2b3a55);
const YELLOW = flat(0xf2b134);
const RED = flat(0xd9513c);
const SKIN = flat(0x9a6242);
const GLOW = flat(0x7ff5e6, 0.8);

function figure(
  parent: Object3D,
  suit: MeshStandardMaterial,
  android: boolean,
): Actor {
  const root = group(parent);
  const legs = [-0.19, 0.19].map((x) => {
    const leg = group(root, x, 0.65);
    part(leg, new CylinderGeometry(0.15, 0.12, 0.5, 6), NAVY, [0, -0.27, 0]);
    part(leg, new BoxGeometry(0.26, 0.18, 0.4), suit, [0, -0.56, 0.06]);
    return leg;
  });
  part(root, new CylinderGeometry(0.42, 0.28, 0.72, 6), suit, [0, 0.98, 0]);
  part(root, new BoxGeometry(0.5, 0.45, 0.24), NAVY, [0, 1.05, -0.32]);
  const arms = [-0.5, 0.5].map((x) => {
    const arm = group(root, x, 1.22);
    part(arm, new IcosahedronGeometry(0.17, 0), suit, [0, 0, 0]);
    part(
      arm,
      new CylinderGeometry(0.09, android ? 0.16 : 0.11, 0.55, 5),
      android ? NAVY : suit,
      [0, -0.33, 0.02],
    );
    return arm;
  });
  part(
    root,
    new IcosahedronGeometry(0.34, 1),
    android ? WHITE : SKIN,
    [0, 1.65, 0],
  );
  if (android)
    part(root, new BoxGeometry(0.5, 0.15, 0.2), GLOW, [0, 1.67, 0.24]);
  else part(root, new ConeGeometry(0.38, 0.3, 7), YELLOW, [0, 1.95, 0]);
  return { root, legs, arms };
}

export function lowPoly(): Style {
  const scene = sceneWithSky(0xf6d9b0);
  scene.add(new HemisphereLight(0xfff0d8, 0xb07a5a, 1.7));
  sunlight(scene, 0xfff1d0, 3, [-10, 18, 9]);
  const next = random(7);

  const geometry = new PlaneGeometry(140, 140, 70, 70).toNonIndexed();
  geometry.rotateX(-Math.PI / 2);
  const points = geometry.getAttribute("position");
  const colors: number[] = [];
  for (let i = 0; i < points.count; i++) {
    const [x, z] = [points.getX(i), points.getZ(i)];
    const outside = Math.max(0, Math.hypot(x, z) - 16);
    const wave = Math.sin(x * 1.7 + z * 0.6) * Math.cos(z * 1.3 - x * 0.4);
    points.setY(i, -0.06 + wave * 0.05 + outside * 0.06 * (1 + wave));
    if (i % 3 === 0) {
      const color = new Color(0xe0a872).offsetHSL(0, 0, (next() - 0.5) * 0.05);
      for (let n = 0; n < 3; n++) colors.push(color.r, color.g, color.b);
    }
  }
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const sand = SAND.clone();
  sand.color.set(0xffffff);
  sand.emissiveIntensity = 0;
  sand.vertexColors = true;
  part(scene, geometry, sand, [0, 0, 0]);
  for (let i = 0; i < 26; i++) {
    const angle = next() * Math.PI * 2;
    const distance = 32 + next() * 22;
    const size = 4 + next() * 7;
    part(
      scene,
      new ConeGeometry(size, size * 1.3, 5),
      ROCK,
      [Math.cos(angle) * distance, size * 0.4, Math.sin(angle) * distance],
      [0, next() * 3, 0],
    );
  }
  for (const [x, z, size] of LAYOUT.rocks)
    part(
      scene,
      new IcosahedronGeometry(size, 0),
      ROCK,
      [x, size * 0.45, z],
      [x, z, 0],
    );
  for (let i = 0; i < 16; i++) {
    const plant = group(scene, (next() - 0.5) * 24, 0, 5 + next() * 8);
    for (let n = 0; n < 3; n++)
      part(
        plant,
        new ConeGeometry(0.1, 0.5 + next() * 0.4, 4),
        TEAL,
        [n * 0.15, 0.25, 0],
        [0, 0, (1 - n) * 0.35],
      );
  }

  const habitat = group(scene, LAYOUT.habitat[0], 0, LAYOUT.habitat[1]);
  part(
    habitat,
    new CylinderGeometry(2.3, 2.6, 2.6, 8),
    WHITE,
    [0, 1.3, 0],
    [0, Math.PI / 8, 0],
  );
  part(
    habitat,
    new ConeGeometry(2.7, 1.2, 8),
    TEAL,
    [0, 3.2, 0],
    [0, Math.PI / 8, 0],
  );
  part(habitat, new BoxGeometry(1.5, 2.1, 0.6), NAVY, [0, 1.05, 2.3]);
  part(habitat, new BoxGeometry(1.1, 1.8, 0.1), YELLOW, [0, 0.9, 2.62]);
  for (const side of [-1, 1]) {
    part(habitat, new CylinderGeometry(1.5, 1.7, 1.9, 7), WHITE, [
      side * 3.7,
      0.95,
      -0.3,
    ]);
    part(habitat, new ConeGeometry(1.8, 0.8, 7), RED, [side * 3.7, 2.3, -0.3]);
  }
  part(habitat, new CylinderGeometry(0.06, 0.09, 2.4, 4), NAVY, [0.6, 4.4, 0]);
  part(habitat, new IcosahedronGeometry(0.2, 0), RED, [0.6, 5.6, 0]);

  LAYOUT.crates.forEach(([x, z, turn], i) => {
    const crate = group(scene, x, i === 2 ? 1.1 : 0, z, turn);
    part(
      crate,
      new BoxGeometry(1.1, 1.1, 1.1),
      [YELLOW, TEAL, RED][i]!,
      [0, 0.55, 0],
    );
    part(crate, new BoxGeometry(1.2, 0.2, 1.2), NAVY, [0, 0.55, 0]);
  });

  const desk = group(scene, LAYOUT.console[0], 0, LAYOUT.console[1], -0.3);
  part(desk, new CylinderGeometry(0.3, 0.5, 0.9, 5), NAVY, [0, 0.45, 0]);
  part(desk, new BoxGeometry(1.3, 0.14, 0.8), WHITE, [0, 0.98, 0], [0.5, 0, 0]);
  part(
    desk,
    new BoxGeometry(1.1, 0.06, 0.6),
    GLOW,
    [0, 1.07, 0.03],
    [0.5, 0, 0],
  );

  const rover = group(scene, LAYOUT.rover[0], 0, LAYOUT.rover[1], -0.5);
  part(rover, new BoxGeometry(1.8, 0.7, 3), YELLOW, [0, 0.95, 0]);
  part(
    rover,
    new CylinderGeometry(0.7, 1, 0.9, 4),
    WHITE,
    [0, 1.7, 0.5],
    [0, Math.PI / 4, 0],
  );
  for (const x of [-1, 1])
    for (const z of [-1, 0, 1])
      part(
        rover,
        new CylinderGeometry(0.5, 0.5, 0.4, 8),
        NAVY,
        [x, 0.5, z * 1.05],
        [0, 0, Math.PI / 2],
      );

  for (const [x, z] of LAYOUT.lamps) {
    part(scene, new CylinderGeometry(0.06, 0.12, 2.6, 5), NAVY, [x, 1.3, z]);
    part(scene, new IcosahedronGeometry(0.3, 0), GLOW, [x, 2.7, z]);
  }

  const human = figure(scene, RED, false);
  human.root.position.set(LAYOUT.human[0], 0, LAYOUT.human[1]);
  human.root.rotation.y = 2.4;

  const drones = [0, 1].map(() => {
    const drone = group(scene);
    part(drone, new IcosahedronGeometry(0.22, 0), WHITE, [0, 0, 0]);
    part(drone, new BoxGeometry(0.9, 0.05, 0.16), TEAL, [0, 0.08, 0]);
    part(drone, new IcosahedronGeometry(0.09, 0), GLOW, [0, 0, 0.2]);
    return drone;
  });
  return {
    scene,
    hero: figure(scene, TEAL, true),
    drones,
    fog: [22, 60],
    exposure: 1,
    bloom: 0,
  };
}
