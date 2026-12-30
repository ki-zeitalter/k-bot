// A page for judging assets, started with `npm run assets:view`. It is not part of the published game:
// the normal build starts at the index.html in the project's folder, which does not lead here.
import { loadModel, type LoadedModel } from "../rendering/index.ts";
import { loadSound } from "../sound/index.ts";
import { viewedAssets, type ViewedAsset } from "./assets.ts";
import { createSoundPlayer } from "./sound-player.ts";
import { createStage } from "./stage.ts";

function find<T extends Element>(selector: string, type: new () => T): T {
  const element = document.querySelector(selector);
  if (!(element instanceof type))
    throw new Error(`index.html has no fitting ${selector}`);
  return element;
}

const main = find("main", HTMLElement);
const caption = find("#caption", HTMLElement);
const assetList = find("nav", HTMLElement);
const stageElement = find("#stage", HTMLElement);
const modelControls = find("#model-controls", HTMLFormElement);
const closeUp = find("[value=close-up]", HTMLInputElement);
const guides = find("#guides", HTMLInputElement);
const clipList = find("#clip-buttons", HTMLElement);
const soundControls = find("#sound-controls", HTMLFormElement);
const playButton = find("#play", HTMLButtonElement);
const loop = find("#loop", HTMLInputElement);

const stage = createStage(find("canvas", HTMLCanvasElement), stageElement);
const player = createSoundPlayer(() => {
  playButton.textContent = "Play";
});

/** Counts the choices, so that what loads too late is not shown. */
let choice = 0;
let shownModel: LoadedModel | undefined;
let shownSound: AudioBuffer | undefined;
/** True once a picture was posed: from then on, nothing moves by itself. */
let posed = false;

/** One button per entry, of which the last one clicked is marked as pressed. */
function addButton(list: Element, text: string, onClick: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.addEventListener("click", () => {
    for (const other of list.querySelectorAll("button"))
      other.setAttribute("aria-pressed", String(other === button));
    onClick();
  });
  list.append(button);
  return button;
}

function showModel(name: string, model: LoadedModel) {
  shownModel = model;
  stage.show(model);
  stage.draw();
  caption.textContent = `${name}: ${stage.size}. One square of the grid is 1 m.`;
  const still = addButton(clipList, "Still pose", () => stage.play(null));
  still.setAttribute("aria-pressed", "true");
  for (const clip of model.clips)
    addButton(clipList, clip.name, () => stage.play(clip.name));
}

function showSound(name: string, sound: AudioBuffer | undefined) {
  shownSound = sound;
  playButton.disabled = !sound;
  caption.textContent = sound
    ? `${name}: ${sound.duration.toFixed(2)} s`
    : `${name} could not be loaded, see the browser's console`;
}

/** Empties the page, so that nothing of the asset before is left while the next one loads. */
function clear() {
  player.stop();
  shownModel = undefined;
  shownSound = undefined;
  clipList.replaceChildren();
  for (const element of [stageElement, modelControls, soundControls])
    element.hidden = true;
}

async function select(asset: ViewedAsset) {
  choice += 1;
  const chosen = choice;
  clear();
  main.ariaBusy = "true";
  caption.textContent = `${asset.name}: loading…`;
  // Keeps the asset when the page is reloaded, such as after preparing it again.
  history.replaceState(null, "", `?asset=${encodeURIComponent(asset.name)}`);

  if (asset.kind === "model") {
    const model = await loadModel(asset.url, asset.name);
    if (chosen !== choice) return;
    stageElement.hidden = false;
    modelControls.hidden = false;
    showModel(asset.name, model);
  } else if (asset.kind === "sound") {
    const sound = await loadSound(asset.url, asset.name);
    if (chosen !== choice) return;
    showSound(asset.name, sound);
    soundControls.hidden = false;
  } else {
    caption.textContent = `${asset.name}: the viewer shows only models and sounds`;
  }
  main.ariaBusy = "false";
}

modelControls.addEventListener("change", () => {
  stage.setView(closeUp.checked ? "close-up" : "game-size");
  stage.setGuides(guides.checked);
});

playButton.addEventListener("click", () => {
  if (player.playing) {
    player.stop();
  } else if (shownSound) {
    player.start(shownSound, loop.checked);
    playButton.textContent = "Stop";
  }
});
loop.addEventListener("change", () => player.setLoop(loop.checked));

window.assetViewer = {
  models: viewedAssets
    .filter(({ kind }) => kind === "model")
    .map(({ name }) => name),
  get clips() {
    return (shownModel?.clips ?? []).map(({ name, duration }) => ({
      name,
      duration,
    }));
  },
  pose({ view, side, clip }) {
    posed = true;
    document.body.classList.add("picture");
    stage.setView(view);
    // At game size, a picture shows what players will see.
    stage.setGuides(view === "close-up");
    if (side) stage.lookFrom(side);
    stage.play(clip?.name ?? null);
    stage.advance(clip?.time ?? 0);
  },
};

let previous: number | undefined;
function frame(now: number) {
  if (!posed) stage.advance((now - (previous ?? now)) / 1000);
  previous = now;
  stage.draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const wanted = new URLSearchParams(location.search).get("asset");
const buttons = viewedAssets.map((asset) => ({
  name: asset.name,
  button: addButton(assetList, asset.name, () => void select(asset)),
}));
(buttons.find(({ name }) => name === wanted) ?? buttons[0])?.button.click();
