// PROTOTYPE, throwaway. Style C: comic look. Two light steps, ink outlines, four colors, lanky silhouettes.
import {
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  CylinderGeometry,
  DataTexture,
  DodecahedronGeometry,
  EdgesGeometry,
  BackSide,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshToonMaterial,
  NearestFilter,
  PlaneGeometry,
  RedFormat,
  SphereGeometry,
  type BufferGeometry,
  type Object3D,
} from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import {
  group,
  LAYOUT,
  part,
  sceneWithSky,
  sunlight,
  type Actor,
  type Style,
} from "./shared.ts";

const steps = new DataTexture(
  new Uint8Array([90, 90, 255, 255]),
  4,
  1,
  RedFormat,
);
steps.minFilter = steps.magFilter = NearestFilter;
steps.needsUpdate = true;

const INK_COLOR = 0x1b1430;
const toon = (color: number) =>
  new MeshToonMaterial({ color, gradientMap: steps });
const BONE = toon(0xf4ead2);
const CORAL = toon(0xf2543d);
const PLUM = toon(0x5a3a78);
const TEAL = toon(0x38b2ac);
const INK = toon(INK_COLOR);
const SHINE = new MeshBasicMaterial({ color: 0xffe14d });
const HULL = new MeshBasicMaterial({ color: INK_COLOR, side: BackSide });
const LINE = new LineBasicMaterial({ color: INK_COLOR });

/** Adds a shape with a thick ink outline and thin inner edges. */
function inked(
  parent: Object3D,
  geometry: BufferGeometry,
  material: MeshToonMaterial | MeshBasicMaterial,
  position: [number, number, number],
  rotation: [number, number, number] = [0, 0, 0],
  width = 0.035,
) {
  const mesh = part(parent, geometry, material, position, rotation);
  // Joined corners get one shared normal, so that the enlarged copy has no gaps at hard edges.
  let shell = geometry.clone();
  shell.deleteAttribute("normal");
  shell.deleteAttribute("uv");
  shell = mergeVertices(shell, 1e-3);
  shell.computeVertexNormals();
  const points = shell.getAttribute("position");
  const normals = shell.getAttribute("normal");
  for (let i = 0; i < points.count; i++)
    points.setXYZ(
      i,
      points.getX(i) + normals.getX(i) * width,
      points.getY(i) + normals.getY(i) * width,
      points.getZ(i) + normals.getZ(i) * width,
    );
  mesh.add(
    new Mesh(shell, HULL),
    new LineSegments(new EdgesGeometry(geometry, 40), LINE),
  );
  return mesh;
}

function figure(
  parent: Object3D,
  suit: MeshToonMaterial,
  android: boolean,
): Actor {
  const root = group(parent);
  const legs = [-0.13, 0.13].map((x) => {
    const leg = group(root, x, 1.05);
    inked(leg, new CapsuleGeometry(0.07, 0.75, 4, 10), INK, [0, -0.45, 0]);
    inked(leg, new CylinderGeometry(0.1, 0.17, 0.4, 10), suit, [0, -0.78, 0]);
    inked(leg, new BoxGeometry(0.2, 0.12, 0.42), suit, [0, -0.99, 0.08]);
    return leg;
  });
  inked(
    root,
    new CylinderGeometry(0.36, 0.13, 0.75, 4, 1),
    suit,
    [0, 1.4, 0],
    [0, Math.PI / 4, 0],
  );
  const arms = [-0.4, 0.4].map((x) => {
    const arm = group(root, x, 1.7);
    inked(arm, new SphereGeometry(0.13, 12, 8), BONE, [0, 0, 0]);
    inked(arm, new CapsuleGeometry(0.05, 0.4, 4, 8), INK, [0, -0.3, 0]);
    inked(
      arm,
      new CylinderGeometry(0.07, android ? 0.17 : 0.1, 0.48, 8),
      suit,
      [0, -0.65, 0.02],
    );
    return arm;
  });
  if (android) {
    inked(root, new CapsuleGeometry(0.17, 0.2, 6, 14), BONE, [0, 2.05, 0]);
    part(root, new BoxGeometry(0.3, 0.07, 0.12), SHINE, [0, 2.08, 0.13]);
    // A short cape makes the silhouette readable from far above.
    inked(
      root,
      new CylinderGeometry(0.2, 0.42, 0.85, 8, 1, false, Math.PI / 2, Math.PI),
      PLUM,
      [0, 1.4, -0.12],
    );
  } else {
    inked(root, new SphereGeometry(0.27, 16, 12), BONE, [0, 2, 0]);
    part(root, new BoxGeometry(0.32, 0.2, 0.1), INK, [0, 2, 0.22]);
  }
  return { root, legs, arms };
}

export function ink(): Style {
  const scene = sceneWithSky(0xf7a072);
  scene.add(new HemisphereLight(0xffffff, 0xc9a0dc, 1.6));
  sunlight(scene, 0xffffff, 2.6, [-14, 13, 8]);

  part(
    scene,
    new PlaneGeometry(140, 140),
    toon(0xe9b99a),
    [0, -0.02, 0],
    [-Math.PI / 2, 0, 0],
  );
  part(
    scene,
    new PlaneGeometry(21, 21),
    toon(0xf6d8b8),
    [0, 0, 0],
    [-Math.PI / 2, 0, 0],
  );
  const flatInk = new MeshBasicMaterial({ color: INK_COLOR });
  for (const side of [-10.5, 10.5]) {
    part(scene, new BoxGeometry(21, 0.02, 0.1), flatInk, [0, 0.01, side]);
    part(scene, new BoxGeometry(0.1, 0.02, 21), flatInk, [side, 0.01, 0]);
  }
  for (let i = 0; i < 6; i++)
    part(
      scene,
      new BoxGeometry(0.5, 0.02, 1.4),
      CORAL,
      [-2.5 + i, 0.01, -5],
      [0, 0.5, 0],
    );
  const disc = new MeshBasicMaterial({ color: 0xffe9b0, fog: false });
  part(scene, new CircleGeometry(16, 48), disc, [14, 14, -68]).castShadow =
    false;
  for (let i = 0; i < 9; i++)
    inked(
      scene,
      new CylinderGeometry(1 + (i % 3), 2.5 + (i % 2) * 2, 9 + (i % 4) * 4, 6),
      PLUM,
      [-44 + i * 11, 4, -34 - (i % 3) * 6],
      [0, i, 0],
      0.12,
    );

  for (const [x, z, size] of LAYOUT.rocks)
    inked(
      scene,
      new DodecahedronGeometry(size, 0),
      PLUM,
      [x, size * 0.6, z],
      [x, z, 0],
      0.05,
    ).scale.y = 1.5;

  const habitat = group(scene, LAYOUT.habitat[0], 0, LAYOUT.habitat[1]);
  inked(
    habitat,
    new SphereGeometry(3, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    BONE,
    [0, 0, 0],
    [0, 0, 0],
    0.06,
  );
  inked(
    habitat,
    new CylinderGeometry(3.05, 3.05, 0.4, 24),
    CORAL,
    [0, 0.2, 0],
    [0, 0, 0],
    0.06,
  );
  inked(
    habitat,
    new CylinderGeometry(1.1, 1.1, 1.2, 20, 1),
    CORAL,
    [0, 1.1, 2.7],
    [Math.PI / 2, 0, 0],
    0.05,
  );
  part(habitat, new CircleGeometry(0.85, 24), INK, [0, 1.1, 3.32]);
  for (const side of [-1, 1]) {
    inked(
      habitat,
      new CylinderGeometry(0.75, 0.75, 4.5 + side, 12),
      TEAL,
      [side * 4.2, 2.2, 0],
      [0, 0, 0],
      0.05,
    );
    inked(
      habitat,
      new CylinderGeometry(0.95, 0.95, 0.3, 12),
      BONE,
      [side * 4.2, 3.4, 0],
      [0, 0, 0],
      0.05,
    );
  }
  inked(habitat, new CylinderGeometry(0.04, 0.12, 4, 6), INK, [0, 4.8, 0]);
  inked(habitat, new SphereGeometry(0.25, 12, 8), CORAL, [0, 6.8, 0]);

  LAYOUT.crates.forEach(([x, z, turn], i) => {
    const crate = group(scene, x, i === 2 ? 1.15 : 0, z, turn);
    inked(
      crate,
      new BoxGeometry(1.15, 1.15, 1.15),
      [TEAL, BONE, CORAL][i]!,
      [0, 0.575, 0],
    );
    part(crate, new BoxGeometry(1.17, 0.16, 1.17), INK, [0, 0.8, 0]);
  });

  const desk = group(scene, LAYOUT.console[0], 0, LAYOUT.console[1], -0.3);
  inked(desk, new CylinderGeometry(0.12, 0.4, 1.1, 8), PLUM, [0, 0.55, 0]);
  inked(
    desk,
    new BoxGeometry(1.4, 0.9, 0.16),
    BONE,
    [0, 1.45, 0],
    [-0.35, 0, 0],
  );
  part(
    desk,
    new BoxGeometry(1.15, 0.65, 0.04),
    SHINE,
    [0, 1.48, 0.08],
    [-0.35, 0, 0],
  );

  const rover = group(scene, LAYOUT.rover[0], 0, LAYOUT.rover[1], -0.5);
  inked(rover, new BoxGeometry(1.3, 0.5, 3.2), CORAL, [0, 1.25, 0]);
  inked(rover, new SphereGeometry(0.7, 16, 10), TEAL, [0, 1.65, 0.7]);
  for (const x of [-1, 1])
    for (const z of [-1.15, 1.15]) {
      inked(
        rover,
        new CylinderGeometry(0.75, 0.75, 0.45, 16),
        INK,
        [x, 0.75, z],
        [0, 0, Math.PI / 2],
      );
      part(
        rover,
        new CylinderGeometry(0.35, 0.35, 0.48, 12),
        BONE,
        [x, 0.75, z],
        [0, 0, Math.PI / 2],
      );
    }

  for (const [x, z] of LAYOUT.lamps) {
    inked(scene, new CylinderGeometry(0.05, 0.05, 3.4, 6), INK, [x, 1.7, z]);
    inked(scene, new SphereGeometry(0.32, 12, 8), SHINE, [x, 3.5, z]);
  }

  const human = figure(scene, TEAL, false);
  human.root.position.set(LAYOUT.human[0], 0, LAYOUT.human[1]);
  human.root.rotation.y = 2.4;

  const drones = [0, 1].map(() => {
    const drone = group(scene);
    inked(drone, new SphereGeometry(0.2, 12, 8), INK, [0, 0, 0]);
    inked(
      drone,
      new CylinderGeometry(0.42, 0.42, 0.05, 16),
      CORAL,
      [0, 0.05, 0],
    );
    part(drone, new SphereGeometry(0.09, 10, 8), SHINE, [0, -0.02, 0.17]);
    return drone;
  });
  return {
    scene,
    hero: figure(scene, CORAL, true),
    drones,
    fog: [30, 75],
    exposure: 1,
    bloom: 0,
  };
}
