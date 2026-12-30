import { Vector3, type Camera } from "three";
import type { Position } from "../simulation/index.ts";

/** Where the camera shows a position, in CSS pixels from the top left of a canvas of this size. */
export function toScreen(
  { x, y, z }: Position,
  camera: Camera,
  width: number,
  height: number,
): { x: number; y: number } {
  const projected = new Vector3(x, y, z).project(camera);
  return {
    x: ((1 + projected.x) / 2) * width,
    y: ((1 - projected.y) / 2) * height,
  };
}
