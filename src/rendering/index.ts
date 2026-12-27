import {
  BoxGeometry,
  Color,
  DirectionalLight,
  GridHelper,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  WebGLRenderer,
} from "three";
import { GROUND_EXTENT, type SimulationState } from "../simulation/index.ts";

const OBJECT_SIZE = 1;
// The object's center can reach the edge, so the ground is drawn a little larger.
const GROUND_SIZE = 2 * GROUND_EXTENT + OBJECT_SIZE;

export interface Rendering {
  draw(state: SimulationState): void;
}

export function createRendering(canvas: HTMLCanvasElement): Rendering {
  const renderer = new WebGLRenderer({ canvas, antialias: true });

  const camera = new PerspectiveCamera(50);
  camera.position.set(0, 14, 18);
  camera.lookAt(0, 0, 0);

  const ground = new Mesh(
    new PlaneGeometry(GROUND_SIZE, GROUND_SIZE),
    new MeshStandardMaterial({ color: 0x4d7c4a }),
  );
  ground.rotation.x = -Math.PI / 2;
  const grid = new GridHelper(GROUND_SIZE, GROUND_SIZE, 0x2f4f2d, 0x3f663c);
  grid.position.y = 0.01;

  const object = new Mesh(
    new BoxGeometry(OBJECT_SIZE, OBJECT_SIZE, OBJECT_SIZE),
    new MeshStandardMaterial({ color: 0xe07a3f }),
  );
  object.position.y = OBJECT_SIZE / 2;

  const sun = new DirectionalLight(0xffffff, 2);
  sun.position.set(5, 10, 7);

  const scene = new Scene();
  scene.background = new Color(0x9fc5e8);
  scene.add(
    ground,
    grid,
    object,
    sun,
    new HemisphereLight(0xffffff, 0x4d7c4a, 1.5),
  );

  function fitToWindow() {
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  }
  fitToWindow();
  window.addEventListener("resize", fitToWindow);

  return {
    draw(state) {
      object.position.x = state.object.x;
      object.position.y = OBJECT_SIZE / 2 + state.object.y;
      object.position.z = state.object.z;
      renderer.render(scene, camera);
    },
  };
}
