import type { Mission, Position } from "./mission.ts";

/** Predefined Object Event sent by the game after all Object Instances have initialized. */
export const MISSION_STARTED = "mission started";

export interface QueuedEvent {
  readonly kind: "event";
  readonly name: string;
  readonly sender: string | null;
  readonly values: Readonly<Record<string, unknown>>;
}

export interface QueuedActionCall {
  readonly kind: "action";
  readonly caller: string;
  readonly target: string;
  readonly action: string;
  readonly values: Readonly<Record<string, unknown>>;
}

export interface QueuedResume {
  readonly kind: "resume";
  readonly waitId: number;
  readonly objectId: string;
  readonly routineId: number | null;
  readonly value: unknown;
}

/** Plain-data entry waiting for the next Simulation Step. */
export type QueueItem = QueuedEvent | QueuedActionCall | QueuedResume;

/** Plain-data timer for an in-flight `wait(seconds)` call. */
export interface ActiveWait {
  readonly waitId: number;
  readonly objectId: string;
  readonly routineId: number | null;
  readonly remainingSteps: number;
}

/** Plain-data state for an in-flight `self.parts.<name>.moveTo(place, seconds)` call. */
export interface ActivePartMovement {
  readonly waitId: number;
  readonly objectId: string;
  readonly routineId: number | null;
  readonly partName: string;
  readonly start: Position;
  readonly target: Position;
  readonly elapsedSteps: number;
  readonly totalSteps: number;
}

export interface PartialPosition {
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
}

export interface ObjectCodeErrorOptions {
  readonly line?: number;
  readonly disable?: boolean;
}

/** Callbacks the Simulation supplies to the Object Code runner. */
export interface ObjectCodeHost {
  registerListener(
    objectId: string,
    eventName: string,
    selfOnly: boolean,
  ): void;
  startWait(
    objectId: string,
    routineId: number | null,
    seconds: number,
  ): number;
  startPartMove(
    objectId: string,
    routineId: number | null,
    partName: string,
    target: PartialPosition,
    seconds: number,
  ): number;
  beginRoutine(objectId: string): number;
  log(objectId: string, text: string, line?: number): void;
  random(): number;
  reportError(
    objectId: string,
    text: string,
    options?: ObjectCodeErrorOptions,
  ): void;
}

/** Small interface between the Simulation and the interpreter running Object Code. */
export interface ObjectCodeRunner {
  initialize(mission: Mission, host: ObjectCodeHost): void;
  dispatchEvent(
    objectId: string,
    eventName: string,
    sender: string | null,
    values: Readonly<Record<string, unknown>>,
  ): void;
  resumeWait(
    waitId: number,
    objectId: string,
    routineId: number | null,
    value: unknown,
  ): void;
  cancelWaits(waitIds: readonly number[]): void;
  disableObject(objectId: string): void;
  dispose(): void;
}
