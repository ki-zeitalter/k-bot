import { assetCatalog } from "./asset-catalog/index.ts";
import { mountCredits } from "./credits/index.ts";
import { collectUsedAssets, readMission } from "./mission-files/index.ts";
import { createBrowserPlaybackSession } from "./mission-runner/browser.ts";
import { builtInMissions, type BuiltInMission } from "./missions/index.ts";
import { mountPageUi, type PageView } from "./page/index.ts";
import {
  loadMissionModels,
  loadMissionTextures,
  type LoadedMissionModels,
  type LoadedMissionTextures,
} from "./rendering/index.ts";
import type { LogEntry, Mission } from "./simulation/index.ts";
import { loadMissionSounds } from "./sound/index.ts";

const foundCanvas = document.querySelector("canvas");
if (!foundCanvas) throw new Error("index.html has no canvas");
const canvas: HTMLCanvasElement = foundCanvas;
const loadingDisplay = document.querySelector<HTMLElement>(".loading-display");
if (!loadingDisplay) throw new Error("index.html has no loading display");

let view: PageView = "list";
let assetLoadToken = 0;
let activeModels: LoadedMissionModels | undefined;
let activeTextures: LoadedMissionTextures | undefined;

function disposeActiveAssets() {
  activeModels?.dispose();
  activeModels = undefined;
  activeTextures?.dispose();
  activeTextures = undefined;
}

const playback = createBrowserPlaybackSession({
  canvas,
  onOutcome(mission, outcome) {
    if (outcome.status === "running") {
      view = "playing";
      pageUi.showPlaying(mission);
    } else {
      view = "result";
      pageUi.showResult(mission, outcome);
    }
  },
});

async function startMission(
  mission: Mission,
  warnings: readonly LogEntry[],
  seed?: number,
) {
  const token = ++assetLoadToken;
  playback.stop();
  disposeActiveAssets();
  view = "loading";
  pageUi.showLoading();

  const used = collectUsedAssets(mission, assetCatalog);
  const [loadedModels, loadedTextures, loadedSounds] = await Promise.all([
    loadMissionModels(used.models, assetCatalog),
    loadMissionTextures(used.textures, assetCatalog),
    loadMissionSounds(used.sounds, assetCatalog),
  ]);
  if (token !== assetLoadToken) {
    loadedModels.dispose();
    loadedTextures.dispose();
    return;
  }

  activeModels = loadedModels;
  activeTextures = loadedTextures;
  let started = false;
  try {
    started = await playback.start(
      {
        mission,
        warnings,
        loadLog: [
          ...warnings,
          ...loadedModels.log,
          ...loadedTextures.log,
          ...loadedSounds.log,
        ],
        models: loadedModels.models,
        textures: loadedTextures.textures,
        sounds: loadedSounds.sounds,
        failedSounds: loadedSounds.failed,
      },
      seed !== undefined ? { seed } : undefined,
    );
  } finally {
    if (!started && activeModels === loadedModels) {
      playback.stop();
      disposeActiveAssets();
    }
  }
}

async function openMissionFile(file: File) {
  const token = assetLoadToken;
  let text: string;
  try {
    text = await file.text();
  } catch (error) {
    if (token !== assetLoadToken) return;
    const detail = error instanceof Error ? error.message : String(error);
    pageUi.showFileError(file.name, [`Could not read file: ${detail}`]);
    return;
  }
  if (token !== assetLoadToken) return;

  const parsed = readMission(text, { knownAssets: assetCatalog });
  if (!parsed.ok) {
    pageUi.showFileError(file.name, parsed.errors);
    return;
  }
  await startMission(parsed.mission, parsed.warnings);
}

function restartMission() {
  void playback.restart();
}

function returnToList() {
  assetLoadToken += 1;
  playback.stop();
  disposeActiveAssets();
  view = "list";
  pageUi.showList();
}

function resolveMissionInput(inputMission: unknown): BuiltInMission {
  if (typeof inputMission === "string") {
    const match = builtInMissions.find(
      ({ mission }) =>
        mission.id === inputMission || mission.title === inputMission,
    );
    if (match) return match;
    // Also allow passing raw Mission JSON directly as a string.
    const parsed = readMission(inputMission, { knownAssets: assetCatalog });
    if (parsed.ok)
      return { mission: parsed.mission, warnings: parsed.warnings };
    throw new Error(`Mission "${inputMission}" not found`);
  }
  const parsed = readMission(inputMission, { knownAssets: assetCatalog });
  if (!parsed.ok) {
    throw new Error(`Invalid Mission: ${parsed.errors.join("; ")}`);
  }
  return { mission: parsed.mission, warnings: parsed.warnings };
}

const pageUi = mountPageUi(
  document.body,
  canvas,
  loadingDisplay,
  builtInMissions,
  {
    onChooseMission(entry) {
      void startMission(entry.mission, entry.warnings);
    },
    onOpenFile(file) {
      void openMissionFile(file);
    },
    onRestart: restartMission,
    onBackToList: returnToList,
  },
);

mountCredits(document.body, (open) => {
  playback.setInputBlocked(open);
});

pageUi.showList();

// Vite evaluates this condition when it builds, so the normal build does not contain the hook.
// `import.meta.env.DEV` would not do: it is also true in a build with NODE_ENV set to "test".
if (import.meta.env.MODE !== "production") {
  if (new URLSearchParams(location.search).has("paused")) {
    playback.setPaused(true);
  }
  window.testHook = {
    get ready() {
      return (view === "playing" || view === "result") && playback.ready;
    },
    get view() {
      return view;
    },
    get missions() {
      return builtInMissions.map(({ mission }) => ({
        id: mission.id,
        title: mission.title,
      }));
    },
    get state() {
      return playback.state;
    },
    get log() {
      return playback.log;
    },
    get seed() {
      return playback.seed;
    },
    get muted() {
      return playback.muted;
    },
    get startedSounds() {
      return playback.startedSounds;
    },
    get activeSounds() {
      return playback.activeSounds;
    },
    get clip() {
      return playback.clip;
    },
    async startMission(missionOrName, options) {
      const resolved = resolveMissionInput(missionOrName);
      await startMission(resolved.mission, resolved.warnings, options?.seed);
    },
    pause() {
      playback.setPaused(true);
    },
    advance(steps) {
      playback.advance(steps);
    },
    toScreen(position) {
      return playback.toScreen(position);
    },
  };
}
