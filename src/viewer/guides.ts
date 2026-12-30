import {
  ArrowHelper,
  BufferGeometry,
  GridHelper,
  Group,
  LineBasicMaterial,
  LineSegments,
  Vector3,
  type Box3,
  type Camera,
  type Object3D,
} from "three";
import { toScreen } from "../rendering/index.ts";

const COLOR = 0x9fd0ff;
/** Just above the ground, so that the two do not flicker. */
const ABOVE_GROUND = 0.01;
const GRID_METERS = 20;

export const inMeters = (length: number) => `${length.toFixed(2)} m`;

/** Shows direction and size of a model: an arrow to +Z, a measuring rod and a grid of 1 m squares. */
export interface Guides {
  readonly object: Object3D;
  setVisible(visible: boolean): void;
  /** Puts the labels where the camera shows their places, in a view of this size in CSS pixels. */
  placeLabels(camera: Camera, width: number, height: number): void;
  remove(): void;
}

function createRod(bounds: Box3): {
  rod: Object3D;
  foot: Vector3;
  top: Vector3;
} {
  // At this corner, the model hides the rod neither in the game's view nor from any side.
  const gap = 0.15 * Math.max(1, bounds.max.y);
  const foot = new Vector3(bounds.max.x + gap, 0, bounds.min.z - gap);
  const top = foot.clone().setY(bounds.max.y);
  const tick = new Vector3(gap / 3, 0, -gap / 3);
  const points = [foot, top];
  for (const end of [foot, top])
    points.push(end.clone().sub(tick), end.clone().add(tick));
  const rod = new LineSegments(
    new BufferGeometry().setFromPoints(points),
    new LineBasicMaterial({ color: COLOR }),
  );
  return { rod, foot, top };
}

export function createGuides(bounds: Box3, container: HTMLElement): Guides {
  const object = new Group();
  const { rod, foot, top } = createRod(bounds);

  const length = Math.max(0.5, bounds.max.y / 3);
  const start = new Vector3(0, ABOVE_GROUND, bounds.max.z);
  const arrow = new ArrowHelper(
    new Vector3(0, 0, 1),
    start,
    length,
    COLOR,
    length / 3,
    length / 4,
  );

  const grid = new GridHelper(GRID_METERS, GRID_METERS, COLOR, COLOR);
  grid.position.y = ABOVE_GROUND;
  grid.material.transparent = true;
  grid.material.opacity = 0.12;
  object.add(rod, arrow, grid);

  const labels = [
    { text: "0 m", place: foot },
    { text: inMeters(bounds.max.y), place: top },
    { text: "+Z", place: start.clone().setZ(start.z + length * 1.25) },
  ].map(({ text, place }) => {
    const element = document.createElement("span");
    element.className = "guide-label";
    element.textContent = text;
    container.append(element);
    return { element, place };
  });

  return {
    object,
    setVisible(visible) {
      object.visible = visible;
      for (const { element } of labels) element.hidden = !visible;
    },
    placeLabels(camera, width, height) {
      for (const { element, place } of labels) {
        const { x, y } = toScreen(place, camera, width, height);
        element.style.left = `${x}px`;
        element.style.top = `${y}px`;
      }
    },
    remove() {
      object.removeFromParent();
      for (const { element } of labels) element.remove();
    },
  };
}
