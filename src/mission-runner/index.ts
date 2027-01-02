import {
  createObjectCodeRunner,
  type WasmSource,
} from "../object-code/index.ts";
import {
  createSimulation,
  type LogEntry,
  type Mission,
  type ObjectCodeRunner,
  type Simulation,
  type SimulationEvent,
  type SimulationInput,
  type SimulationState,
} from "../simulation/index.ts";

export interface MissionRunnerOptions {
  /** QuickJS WASM module/bytes or async loader used to create an interpreter per Mission run. */
  readonly wasm?: WasmSource;
}

export interface StartMissionOptions {
  /** Start value for random numbers. When omitted, a fresh value is chosen and logged. */
  readonly seed?: number;
  /** Entries recorded while opening or loading the Mission; kept as a verbatim prefix of `runner.log`. */
  readonly initialLog?: readonly LogEntry[];
}

export interface StepResult {
  readonly state: SimulationState;
  readonly events: readonly SimulationEvent[];
  readonly log: readonly LogEntry[];
}

/**
 * Runs a Mission for both the game's page and the Mission Editor (ADR 0017).
 * Works in Node without a browser, and starts, stops and restarts without leaving anything behind.
 */
export interface MissionRunner {
  readonly running: boolean;
  readonly mission: Mission | null;
  readonly seed: number | null;
  /** Current Simulation state. Throws if no Mission is running. */
  readonly state: SimulationState;
  /** All log entries recorded during the current run. */
  readonly log: readonly LogEntry[];
  /**
   * Prepares the new Mission and swaps it in atomically once ready.
   * Resolves to true when this start took effect, or false if a later start or stop superseded it.
   */
  start(mission: Mission, options?: StartMissionOptions): Promise<boolean>;
  stop(): void;
  step(input: SimulationInput): StepResult;
}

function generateSeed(previousSeed: number | null): number {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  const candidate = bytes[0] ?? 1;
  return candidate === previousSeed ? (candidate + 1) >>> 0 : candidate;
}

export function createMissionRunner(
  runnerOptions: MissionRunnerOptions = {},
): MissionRunner {
  let simulation: Simulation | null = null;
  let mission: Mission | null = null;
  let seed: number | null = null;
  let lastSeed: number | null = null;
  let log: LogEntry[] = [];
  let startToken = 0;

  function stop() {
    startToken += 1;
    simulation?.dispose();
    simulation = null;
    mission = null;
    seed = null;
    log = [];
  }

  return {
    get running() {
      return simulation !== null;
    },
    get mission() {
      return mission;
    },
    get seed() {
      return seed;
    },
    get state() {
      if (!simulation) throw new Error("Mission runner is not started");
      return simulation.state;
    },
    get log() {
      return log.slice();
    },
    async start(nextMission, options) {
      const token = ++startToken;
      let codeRunner: ObjectCodeRunner | undefined;
      if (runnerOptions.wasm) {
        codeRunner = await createObjectCodeRunner(runnerOptions.wasm);
        if (token !== startToken) {
          codeRunner.dispose();
          return false;
        }
      }

      const chosenSeed =
        options?.seed !== undefined
          ? options.seed >>> 0
          : generateSeed(lastSeed);
      let nextSimulation: Simulation;
      try {
        nextSimulation = createSimulation(nextMission, chosenSeed, codeRunner);
      } catch (error) {
        codeRunner?.dispose();
        throw error;
      }

      simulation?.dispose();
      simulation = nextSimulation;
      mission = nextMission;
      seed = chosenSeed;
      lastSeed = chosenSeed;
      log = [
        ...(options?.initialLog ?? []),
        {
          step: 0,
          kind: "info",
          text: `Started Mission "${nextMission.title}" (seed: ${chosenSeed})`,
        },
        ...nextSimulation.initialLog,
      ];
      return true;
    },
    stop,
    step(input) {
      if (!simulation) throw new Error("Mission runner is not started");
      const { events, log: stepLog } = simulation.step(input);
      if (stepLog.length > 0) log.push(...stepLog);
      return {
        state: simulation.state,
        events,
        log: stepLog,
      };
    },
  };
}
