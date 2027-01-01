import type { Mission, Position } from "./mission.ts";

/** Predefined Object Event sent by the game after all Object Instances have initialized. */
export const MISSION_STARTED = "mission started";

/** Code of an object that waits, and the Routine it belongs to, if any. */
export interface Waiter {
  readonly waitId: number;
  readonly objectId: string;
  readonly routineId: number | null;
}

export interface QueuedObjectEvent {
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

export interface QueuedResume extends Waiter {
  readonly kind: "resume";
  readonly value: unknown;
}

/** Plain-data entry waiting for the next Simulation Step. */
export type QueueItem = QueuedObjectEvent | QueuedActionCall | QueuedResume;

/** Plain-data timer for an in-flight `wait(seconds)` call. */
export interface ActiveWait extends Waiter {
  readonly remainingSteps: number;
}

/** Plain-data state for an in-flight `self.parts.<name>.moveTo(place, seconds)` call. */
export interface ActivePartMovement extends Waiter {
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
    objectEvent: string,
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
  dispatchObjectEvent(
    objectId: string,
    name: string,
    sender: string | null,
    values: Readonly<Record<string, unknown>>,
  ): void;
  resumeWait(waiter: Waiter, value: unknown): void;
  cancelWaits(waitIds: readonly number[]): void;
  disableObject(objectId: string): void;
  dispose(): void;
}
