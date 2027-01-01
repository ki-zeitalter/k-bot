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
  /** Optional custom factory for the Object Code runner. */
  readonly createCodeRunner?: () => Promise<ObjectCodeRunner>;
}

export interface StartMissionOptions {
  /** Start value for random numbers. When omitted, a fresh value is chosen and logged. */
  readonly seed?: number;
  /** Entries recorded while opening or loading the Mission. */
  readonly initialLog?: readonly LogEntry[];
  /** Optional pre-created Object Code runner to start synchronously without awaiting WASM setup. */
  readonly codeRunner?: ObjectCodeRunner;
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
  start(mission: Mission, options?: StartMissionOptions): Promise<void>;
  stop(): void;
  step(input: SimulationInput): StepResult;
}

function generateSeed(): number {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return bytes[0] ?? 1;
}

export function createMissionRunner(
  runnerOptions: MissionRunnerOptions = {},
): MissionRunner {
  let simulation: Simulation | null = null;
  let mission: Mission | null = null;
  let seed: number | null = null;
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

  async function resolveCodeRunner(
    options: StartMissionOptions | undefined,
  ): Promise<ObjectCodeRunner | undefined> {
    if (options?.codeRunner) return options.codeRunner;
    if (runnerOptions.createCodeRunner) {
      return await runnerOptions.createCodeRunner();
    }
    if (runnerOptions.wasm) {
      return await createObjectCodeRunner(runnerOptions.wasm);
    }
    return undefined;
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
      stop();
      const token = startToken;
      let codeRunner: ObjectCodeRunner | undefined;
      if (options?.codeRunner) {
        codeRunner = options.codeRunner;
      } else {
        codeRunner = await resolveCodeRunner(options);
        if (token !== startToken) {
          codeRunner?.dispose();
          return;
        }
      }

      const chosenSeed =
        options?.seed !== undefined ? options.seed >>> 0 : generateSeed();
      mission = nextMission;
      seed = chosenSeed;
      simulation = createSimulation(nextMission, chosenSeed, codeRunner);
      log = [
        ...(options?.initialLog ?? []),
        {
          step: 0,
          kind: "info",
          text: `Started Mission "${nextMission.title}" (seed: ${chosenSeed})`,
        },
        ...simulation.initialLog,
      ];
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
