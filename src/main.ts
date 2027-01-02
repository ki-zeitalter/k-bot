import { assetCatalog } from "./asset-catalog/index.ts";
import { mountCredits } from "./credits/index.ts";
import { createKeyboardInput } from "./input/index.ts";
import { collectUsedAssets, readMission } from "./mission-files/index.ts";
import { createMissionRunner } from "./mission-runner/index.ts";
import { builtInMissions, type BuiltInMission } from "./missions/index.ts";
import { loadBrowserQuickJsWasm } from "./object-code/browser-wasm.ts";
import { createObjectCodeRunner } from "./object-code/index.ts";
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
  type SimulationState,
} from "./simulation/index.ts";
import { createSound, loadMissionSounds, type Sound } from "./sound/index.ts";

/** Stops catching up steps for this frame on a very slow PC so the browser can draw a frame. */
const MAX_FRAME_STEP_MS = 100;

interface ActiveMission {
  readonly mission: Mission;
  readonly warnings: readonly LogEntry[];
  readonly loadLog: readonly LogEntry[];
  readonly models: ReadonlyMap<string, LoadedModel>;
  readonly sounds: ReadonlyMap<string, AudioBuffer>;
  readonly failedSounds: ReadonlySet<string>;
  readonly wasm: WebAssembly.Module;
}

const foundCanvas = document.querySelector("canvas");
if (!foundCanvas) throw new Error("index.html has no canvas");
const canvas: HTMLCanvasElement = foundCanvas;
const loadingDisplay = document.querySelector<HTMLElement>(".loading-display");
if (!loadingDisplay) throw new Error("index.html has no loading display");

const runner = createMissionRunner({ wasm: loadBrowserQuickJsWasm });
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
/** The value of `activeLoad` for which the current run started; differs while another is prepared. */
let startedLoad = 0;
let rafId: number | undefined;
let creditsOpen = false;
let persistedMuted = false;
let persistedUnlocked = false;
let runtimeLog: LogEntry[] = [];
let previous: number | undefined;
let previousState: SimulationState | undefined;
let paused = false;

function formatMistake(entry: LogEntry): string {
  const subject =
    entry.object && entry.definition
      ? `${entry.object} (${entry.definition})`
      : (entry.object ?? entry.definition);
  const where = [
    subject,
    entry.line !== undefined ? `line ${entry.line}` : undefined,
  ]
    .filter(Boolean)
    .join(", ");
  if (entry.kind === "warning") {
    return where ? `Mission warning (${where}): ${entry.text}` : entry.text;
  }
  return where ? `Object Code error (${where}): ${entry.text}` : entry.text;
}

function logMistakes(entries: readonly LogEntry[]) {
  for (const entry of entries) {
    if (entry.kind === "error") {
      console.error(formatMistake(entry));
    } else if (entry.kind === "warning") {
      console.warn(formatMistake(entry));
    }
  }
}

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

function disposeSound() {
  if (!sound) return;
  persistedMuted = sound.muted;
  if (sound.unlocked) persistedUnlocked = true;
  sound.dispose();
  sound = undefined;
}

function stopActiveRun() {
  stopLoop();
  runner.stop();
  runtimeLog = [];
  previousState = undefined;
  rendering?.unmount();
  disposeSound();
}

function stepOnce(): readonly SimulationEvent[] {
  previousState = runner.state;
  const result = runner.step(input.read());
  logMistakes(result.log);
  return result.events;
}

function syncOutcomeView() {
  if (!activeMission || !runner.running) return;
  const { outcome } = runner.state;
  if (outcome.status === "running" || view === "result") return;
  view = "result";
  pageUi.showResult(activeMission.mission, outcome);
  syncInput();
}

function advance(steps: number) {
  if (!runner.running || !rendering || !sound) {
    throw new Error("No Mission is currently playing");
  }
  const events: SimulationEvent[] = [];
  for (let i = 0; i < steps; i++) {
    events.push(...stepOnce());
  }
  rendering.draw(runner.state, undefined, events);
  sound.update(runner.state, events);
  syncOutcomeView();
}

function stepWithinBudget(steps: number): SimulationEvent[] {
  if (paused || steps <= 0) return [];
  const startedAt = performance.now();
  const events: SimulationEvent[] = [];
  for (let i = 0; i < steps; i++) {
    events.push(...stepOnce());
    if (runner.state.outcome.status !== "running") break;
    if (i + 1 < steps && performance.now() - startedAt >= MAX_FRAME_STEP_MS) {
      break;
    }
  }
  return events;
}

function isMissionView(): boolean {
  return view === "playing" || view === "result";
}

function frame(now: number) {
  if (!isMissionView() || !runner.running || !rendering || !sound) return;
  if (paused || view === "result") {
    previous = now;
    rendering.draw(runner.state);
    rafId = requestAnimationFrame(frame);
    return;
  }
  const steps = clock.stepsDue((now - (previous ?? now)) / 1000);
  previous = now;
  const events = stepWithinBudget(steps);
  const finished = runner.state.outcome.status !== "running";
  rendering.draw(
    runner.state,
    !finished && previousState
      ? { previous: previousState, alpha: clock.fraction }
      : undefined,
    events,
  );
  sound.update(runner.state, events);
  if (finished) syncOutcomeView();
  rafId = requestAnimationFrame(frame);
}

async function beginRun(loaded: ActiveMission, seed: number | undefined) {
  const token = activeLoad;
  const codeRunner = await createObjectCodeRunner(loaded.wasm);
  if (token !== activeLoad) {
    codeRunner.dispose();
    return;
  }

  stopLoop();
  clock.reset();
  runtimeLog = [];
  // Passing a pre-created codeRunner lets runner.start initialize synchronously before returning.
  void runner.start(loaded.mission, {
    seed,
    initialLog: loaded.loadLog,
    codeRunner,
  });
  logMistakes(loaded.warnings);
  logMistakes(runner.log.slice(loaded.loadLog.length));

  rendering ??= createRendering(canvas);
  rendering.mount(runner.state, loaded.models);

  disposeSound();
  sound = createSound(
    {
      sounds: loaded.sounds,
      backgroundSound: loaded.mission.backgroundSound,
      muted: persistedMuted,
      unlocked: persistedUnlocked,
      catalog: assetCatalog,
      failedSounds: loaded.failedSounds,
      onLog(entry) {
        runtimeLog.push(entry);
      },
    },
    window,
  );

  const { outcome } = runner.state;
  if (outcome.status === "running") {
    view = "playing";
    pageUi.showPlaying(loaded.mission);
  } else {
    view = "result";
    pageUi.showResult(loaded.mission, outcome);
  }
  startedLoad = token;
  previousState = runner.state;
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

  const used = collectUsedAssets(mission, assetCatalog);
  const [loadedModels, loadedSounds, wasm] = await Promise.all([
    loadMissionModels(used.models, assetCatalog),
    loadMissionSounds(used.sounds, assetCatalog),
    loadBrowserQuickJsWasm(),
  ]);
  if (token !== activeLoad) return;

  activeMission = {
    mission,
    warnings,
    loadLog: [...warnings, ...loadedModels.log, ...loadedSounds.log],
    models: loadedModels.models,
    sounds: loadedSounds.sounds,
    failedSounds: loadedSounds.failed,
    wasm,
  };
  await beginRun(activeMission, seed);
}

async function openMissionFile(file: File) {
  const token = activeLoad;
  let text: string;
  try {
    text = await file.text();
  } catch (error) {
    if (token !== activeLoad) return;
    const detail = error instanceof Error ? error.message : String(error);
    pageUi.showFileError(file.name, [`Could not read file: ${detail}`]);
    return;
  }
  if (token !== activeLoad) return;

  const parsed = readMission(text, { knownAssets: assetCatalog });
  if (!parsed.ok) {
    pageUi.showFileError(file.name, parsed.errors);
    return;
  }
  await startMission(parsed.mission, parsed.warnings);
}

function restartMission() {
  if (!activeMission) return;
  disposeSound();
  // A second click while the interpreter is being created replaces the first.
  activeLoad += 1;
  void beginRun(activeMission, undefined);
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
      return isMissionView() && startedLoad === activeLoad;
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
      return [...runner.log, ...runtimeLog];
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
    get activeSounds() {
      return sound?.active ?? [];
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
