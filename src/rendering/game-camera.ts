import { OrthographicCamera, type Camera } from "three";
import type { Position } from "../simulation/index.ts";

/** How many meters fit between the top and the bottom of the screen. */
export const VIEW_HEIGHT = 15;
/** The camera looks at this height above the object's place on the ground, so jumps show as jumps. */
const AIM_HEIGHT = 0.8;
/** Along each axis. An orthographic view looks the same from any distance; this one is outside the scene. */
const CAMERA_OFFSET = 30;

export interface GameCamera {
  readonly camera: Camera;
  /** Sets the shape of the view, and how many meters fit between its top and bottom. */
  fit(aspect: number, viewHeight: number): void;
  follow(position: Position): void;
}

export function createGameCamera(): GameCamera {
  const camera = new OrthographicCamera();
  camera.far = 100;

  return {
    camera,
    fit(aspect, viewHeight) {
      camera.top = viewHeight / 2;
      camera.bottom = -camera.top;
      camera.right = camera.top * aspect;
      camera.left = -camera.right;
      camera.updateProjectionMatrix();
    },
    follow({ x, z }) {
      // The same offset along all three axes gives the classic isometric angle: 35.3° down, turned by 45°.
      camera.position.set(x, AIM_HEIGHT, z).addScalar(CAMERA_OFFSET);
      camera.lookAt(x, AIM_HEIGHT, z);
      camera.updateMatrixWorld();
    },
  };
}
