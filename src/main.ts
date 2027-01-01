import { assetCatalog } from "./asset-catalog/index.ts";
import { mountCredits } from "./credits/index.ts";
import { createKeyboardInput } from "./input/index.ts";
import { collectUsedAssets, readMission } from "./mission-files/index.ts";
import { createMissionRunner } from "./mission-runner/index.ts";
import { builtInMissions, type BuiltInMission } from "./missions/index.ts";
import { mountPageUi, type PageView } from "./page/index.ts";
import {
  createRendering,
  loadMissionModels,
  type LoadedModel,
  type Rendering,
} from "./rendering/index.ts";
import {
  createStepClock,
  type LogEntry,
  type Mission,
  type SimulationEvent,
} from "./simulation/index.ts";
import { createSound, loadMissionSounds, type Sound } from "./sound/index.ts";

/** Stops catching up steps for this frame on a very slow PC so the browser can draw a frame. */
const MAX_FRAME_STEP_MS = 100;

interface ActiveMission {
  readonly mission: Mission;
  readonly warnings: readonly LogEntry[];
  readonly models: ReadonlyMap<string, LoadedModel>;
  readonly sounds: ReadonlyMap<string, AudioBuffer>;
}

const canvas = document.querySelector("canvas");
if (!canvas) throw new Error("index.html has no canvas");
const loadingDisplay = document.querySelector<HTMLElement>(".loading-display");
if (!loadingDisplay) throw new Error("index.html has no loading display");

const runner = createMissionRunner();
const clock = createStepClock();
const input = createKeyboardInput(window, () => {
  sound?.toggleMute();
  if (sound) persistedMuted = sound.muted;
});

let view: PageView = "list";
let rendering: Rendering | undefined;
let sound: Sound | undefined;
let activeMission: ActiveMission | undefined;
let activeLoad = 0;
let rafId: number | undefined;
let creditsOpen = false;
let persistedMuted = false;
let previous: number | undefined;
let paused = false;

function syncInput() {
  input.setEnabled(view === "playing" && !creditsOpen);
}

function stopLoop() {
  if (rafId !== undefined) {
    cancelAnimationFrame(rafId);
    rafId = undefined;
  }
  previous = undefined;
}

function stopActiveRun() {
  stopLoop();
  runner.stop();
  rendering?.unmount();
  if (sound) {
    persistedMuted = sound.muted;
    sound.dispose();
    sound = undefined;
  }
}

function advance(steps: number) {
  if (!runner.running || !rendering || !sound) {
    throw new Error("No Mission is currently playing");
  }
  const events: SimulationEvent[] = [];
  for (let i = 0; i < steps; i++) {
    events.push(...runner.step(input.read()).events);
  }
  rendering.draw(runner.state);
  sound.update(runner.state, events);
}

function frame(now: number) {
  if (view !== "playing" || !runner.running || !rendering || !sound) return;
  const steps = clock.stepsDue((now - (previous ?? now)) / 1000);
  previous = now;
  const events: SimulationEvent[] = [];
  if (!paused && steps > 0) {
    const startedAt = performance.now();
    for (let i = 0; i < steps; i++) {
      events.push(...runner.step(input.read()).events);
      if (i + 1 < steps && performance.now() - startedAt >= MAX_FRAME_STEP_MS) {
        break;
      }
    }
  }
  rendering.draw(runner.state);
  sound.update(runner.state, events);
  rafId = requestAnimationFrame(frame);
}

function beginRun(
  loaded: ActiveMission,
  seed: number | undefined,
  initialLog: readonly LogEntry[],
) {
  stopLoop();
  clock.reset();
  runner.start(loaded.mission, { seed, initialLog });

  rendering ??= createRendering(canvas!);
  rendering.mount(runner.state, loaded.models);

  sound?.dispose();
  sound = createSound(
    {
      sounds: loaded.sounds,
      backgroundSound: loaded.mission.backgroundSound,
      muted: persistedMuted,
    },
    window,
  );

  view = "playing";
  pageUi.showPlaying(loaded.mission);
  rendering.draw(runner.state);
  sound.update(runner.state, []);
  syncInput();
  rafId = requestAnimationFrame(frame);
}

async function startMission(
  mission: Mission,
  warnings: readonly LogEntry[],
  seed?: number,
) {
  const token = ++activeLoad;
  stopActiveRun();
  activeMission = undefined;
  view = "loading";
  pageUi.showLoading();
  syncInput();

  const used = collectUsedAssets(mission);
  const [loadedModels, loadedSounds] = await Promise.all([
    loadMissionModels(used.models, assetCatalog),
    loadMissionSounds(used.sounds, assetCatalog),
  ]);
  if (token !== activeLoad) return;

  activeMission = {
    mission,
    warnings,
    models: loadedModels.models,
    sounds: loadedSounds.sounds,
  };
  beginRun(activeMission, seed, [
    ...warnings,
    ...loadedModels.log,
    ...loadedSounds.log,
  ]);
}

function restartMission() {
  if (!activeMission) return;
  if (sound) persistedMuted = sound.muted;
  beginRun(activeMission, undefined, activeMission.warnings);
}

function returnToList() {
  activeLoad += 1;
  stopActiveRun();
  activeMission = undefined;
  view = "list";
  pageUi.showList();
  syncInput();
}

function resolveMissionInput(inputMission: unknown): BuiltInMission {
  if (typeof inputMission === "string") {
    const match = builtInMissions.find(
      ({ mission }) =>
        mission.id === inputMission || mission.title === inputMission,
    );
    if (match) return match;
    // Also allow passing raw Mission JSON directly as a string.
    const parsed = readMission(inputMission);
    if (parsed.ok)
      return { mission: parsed.mission, warnings: parsed.warnings };
    throw new Error(`Mission "${inputMission}" not found`);
  }
  const parsed = readMission(inputMission);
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
    onRestart: restartMission,
    onBackToList: returnToList,
  },
);

mountCredits(document.body, (open) => {
  creditsOpen = open;
  syncInput();
});

pageUi.showList();
syncInput();

// Vite evaluates this condition when it builds, so the normal build does not contain the hook.
// `import.meta.env.DEV` would not do: it is also true in a build with NODE_ENV set to "test".
if (import.meta.env.MODE !== "production") {
  paused = new URLSearchParams(location.search).has("paused");
  window.testHook = {
    get ready() {
      return view === "playing";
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
      return runner.running ? runner.state : null;
    },
    get log() {
      return runner.log;
    },
    get seed() {
      return runner.seed;
    },
    get muted() {
      return sound?.muted ?? persistedMuted;
    },
    get startedSounds() {
      return sound?.started ?? [];
    },
    get clip() {
      return rendering?.clip ?? null;
    },
    async startMission(missionOrName, options) {
      const resolved = resolveMissionInput(missionOrName);
      await startMission(resolved.mission, resolved.warnings, options?.seed);
    },
    pause() {
      paused = true;
    },
    advance,
    toScreen(position) {
      if (!rendering) throw new Error("No Mission is currently playing");
      return rendering.toScreen(position);
    },
  };
}
