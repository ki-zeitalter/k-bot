import {
  createSimulation,
  type LogEntry,
  type Mission,
  type Simulation,
  type SimulationEvent,
  type SimulationInput,
  type SimulationState,
} from "../simulation/index.ts";

export interface StartMissionOptions {
  /** Start value for random numbers. When omitted, a fresh value is chosen and logged. */
  readonly seed?: number;
  /** Entries recorded while opening or loading the Mission. */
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
  start(mission: Mission, options?: StartMissionOptions): void;
  stop(): void;
  step(input: SimulationInput): StepResult;
  /** Appends an external log entry (e.g. a missing Asset during loading). */
  appendLog(entry: LogEntry): void;
}

function generateSeed(): number {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return bytes[0] ?? 1;
}

export function createMissionRunner(): MissionRunner {
  let simulation: Simulation | null = null;
  let mission: Mission | null = null;
  let seed: number | null = null;
  let log: LogEntry[] = [];

  function stop() {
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
    start(nextMission, options) {
      stop();
      const chosenSeed =
        options?.seed !== undefined ? options.seed >>> 0 : generateSeed();
      mission = nextMission;
      seed = chosenSeed;
      simulation = createSimulation(nextMission, chosenSeed);
      log = [
        ...(options?.initialLog ?? []),
        {
          step: 0,
          kind: "info",
          text: `Started Mission "${nextMission.title}" (seed: ${chosenSeed})`,
        },
      ];
    },
    stop,
    step(input) {
      if (!simulation) throw new Error("Mission runner is not started");
      const events = simulation.step(input);
      return {
        state: simulation.state,
        events,
        log: [],
      };
    },
    appendLog(entry) {
      if (!simulation) return;
      log.push(entry);
    },
  };
}
