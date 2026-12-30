import {
  AnimationMixer,
  Box3,
  MathUtils,
  PerspectiveCamera,
  Sphere,
  Vector3,
  type AnimationAction,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  createGameCamera,
  createNightView,
  VIEW_HEIGHT,
  type LoadedModel,
} from "../rendering/index.ts";
import { createGuides, inMeters, type Guides } from "./guides.ts";
import type { Side, ViewName } from "./viewer-hook.ts";

/** Assets are judged at the size they have on a screen of this height, however large the viewer is. */
const SCREEN_HEIGHT = 1080;
const CLOSE_UP_ANGLE = 30;
/** Leaves room for the guides, and for limbs that a clip stretches out. */
const CLOSE_UP_MARGIN = 1.3;

const FIRST_SIDE: Side = { turn: 35, tilt: 15 };

/** Shows one model at a time in the game's night. */
export interface Stage {
  /** Replaces the model, which then holds a still pose. */
  show(model: LoadedModel): void;
  /** Width, height and depth of the model as text. */
  readonly size: string;
  setView(view: ViewName): void;
  lookFrom(side: Side): void;
  setGuides(visible: boolean): void;
  /** Starts a clip from its beginning. Without a name, the model holds a still pose. */
  play(clip: string | null): void;
  /** Moves the clip that plays on by this many seconds. */
  advance(seconds: number): void;
  /** Draws only if something has changed, because a drawing takes long without a graphics card. */
  draw(): void;
}

export function createStage(
  canvas: HTMLCanvasElement,
  container: HTMLElement,
): Stage {
  const night = createNightView(canvas);
  const gameCamera = createGameCamera();
  gameCamera.follow({ x: 0, y: 0, z: 0 });
  const closeUp = new PerspectiveCamera(CLOSE_UP_ANGLE, 1, 0.05, 300);
  const controls = new OrbitControls(closeUp, canvas);

  let view: ViewName = "game-size";
  let guidesVisible = true;
  let bounds = new Box3();
  let guides: Guides | undefined;
  let shown: { model: LoadedModel; mixer: AnimationMixer } | undefined;
  let action: AnimationAction | undefined;
  let fitted = "";
  let changed = true;
  controls.addEventListener("change", () => {
    changed = true;
  });

  function setView(next: ViewName) {
    view = next;
    changed = true;
    controls.enabled = view === "close-up";
  }
  setView(view);

  /** Checked before each drawing, because the size of the viewer can change at any time. */
  function fit(width: number, height: number) {
    const size = `${width}x${height}@${window.devicePixelRatio}`;
    if (size === fitted) return;
    fitted = size;
    changed = true;
    night.setSize(width, height);
    gameCamera.fit(width / height, (VIEW_HEIGHT * height) / SCREEN_HEIGHT);
    closeUp.aspect = width / height;
    closeUp.updateProjectionMatrix();
  }

  function lookFrom({ turn, tilt }: Side) {
    const { center, radius } = bounds.getBoundingSphere(new Sphere());
    const distance =
      (CLOSE_UP_MARGIN * radius) /
      Math.sin(MathUtils.degToRad(CLOSE_UP_ANGLE / 2));
    controls.target.copy(center);
    closeUp.position
      .setFromSphericalCoords(
        distance,
        MathUtils.degToRad(90 - tilt),
        MathUtils.degToRad(turn),
      )
      .add(center);
    controls.update();
    changed = true;
  }

  return {
    get size() {
      const { x, y, z } = bounds.getSize(new Vector3());
      return `${inMeters(x)} wide, ${inMeters(y)} high, ${inMeters(z)} deep`;
    },
    show(model) {
      shown?.mixer.stopAllAction();
      shown?.model.object.removeFromParent();
      guides?.remove();

      action = undefined;
      shown = { model, mixer: new AnimationMixer(model.object) };
      night.scene.add(model.object);
      // `true` measures the vertices themselves, moved by the skeleton.
      bounds = new Box3().setFromObject(model.object, true);
      guides = createGuides(bounds, container);
      guides.setVisible(guidesVisible);
      night.scene.add(guides.object);
      lookFrom(FIRST_SIDE);
    },
    setView,
    lookFrom,
    setGuides(visible) {
      guidesVisible = visible;
      guides?.setVisible(visible);
      changed = true;
    },
    play(name) {
      action?.stop();
      const clip = shown?.model.clips.find((other) => other.name === name);
      action = clip && shown?.mixer.clipAction(clip).play();
      changed = true;
    },
    advance(seconds) {
      if (!action) return;
      shown?.mixer.update(seconds);
      changed = true;
    },
    draw() {
      const { clientWidth: width, clientHeight: height } = container;
      if (width === 0 || height === 0) return;
      fit(width, height);
      if (!changed) return;
      changed = false;
      const camera = view === "game-size" ? gameCamera.camera : closeUp;
      night.draw(camera);
      guides?.placeLabels(camera, width, height);
    },
  };
}
