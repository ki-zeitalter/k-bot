import type { Mission, PartLight, Position } from "./mission.ts";

/** Predefined Object Event sent by the game after all Object Instances have initialized. */
export const MISSION_STARTED = "mission started";

/** Predefined Object Event sent in the name of the asked object once an Object Action is performed. */
export const ACTION_PERFORMED = "action performed";

/** Predefined Object Event sent in the name of the asked object when an Object Action is refused. */
export const ACTION_REFUSED = "action refused";

/** All predefined and reserved Object Event names; Object Code may listen to them, never send them. */
export const PREDEFINED_OBJECT_EVENTS: ReadonlySet<string> = new Set([
  MISSION_STARTED,
  ACTION_PERFORMED,
  ACTION_REFUSED,
  "accepted",
  "picked up",
  "put down",
  "android glimpsed",
  "android noticed",
  "android lost",
  "noise heard",
  "area entered",
  "area left",
  "movement blocked",
]);

/** Names on an object handle in the Object Code interface; an own Property with one of these wins and is logged. */
export const OBJECT_INTERFACE_NAMES: ReadonlySet<string> = new Set([
  "id",
  "name",
  "tags",
  "position",
  "rotation",
  "visible",
  "parts",
  "distanceTo",
  "hasTag",
  "on",
  "call",
  "isAvailable",
  "setAvailable",
  "sound",
  "playSound",
  "playAnimation",
  "remove",
]);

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

export interface ObjectActionCall {
  readonly caller: string;
  readonly target: string;
  readonly action: string;
  readonly values: Readonly<Record<string, unknown>>;
}

export interface QueuedActionCall extends ObjectActionCall {
  readonly kind: "action";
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
export interface ActivePartMove extends Waiter {
  readonly kind: "move";
  readonly partName: string;
  readonly start: Position;
  readonly target: Position;
  readonly elapsedSteps: number;
  readonly totalSteps: number;
}

/** Plain-data state for an in-flight `self.parts.<name>.turnTo(angle, seconds)` call. */
export interface ActivePartTurn extends Waiter {
  readonly kind: "turn";
  readonly partName: string;
  readonly start: number;
  readonly target: number;
  readonly elapsedSteps: number;
  readonly totalSteps: number;
}

/** Plain-data state for an in-flight Part movement (`moveTo` or `turnTo`). */
export type ActivePartMovement = ActivePartMove | ActivePartTurn;

export interface PartialPosition {
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
}

export interface ObjectCodeErrorOptions {
  readonly line?: number;
  readonly disable?: boolean;
}

export type ActionCallOutcome =
  | { readonly status: "performed" }
  | { readonly status: "refused"; readonly reason: string };

/** Callbacks the Simulation supplies to the Object Code runner. */
export interface ObjectCodeHost {
  registerListener(
    objectId: string,
    objectEvent: string,
    selfOnly: boolean,
  ): void;
  sendObjectEvent(
    senderId: string,
    name: string,
    values: Readonly<Record<string, unknown>>,
  ): void;
  callObjectAction(call: ObjectActionCall): void;
  setActionAvailable(
    objectId: string,
    action: string,
    available: boolean,
  ): boolean;
  isActionAvailable(objectId: string, action: string): boolean;
  getObjectPosition(objectId: string): Position | undefined;
  getObjectRotation(objectId: string): number | undefined;
  getObjectVisible(objectId: string): boolean | undefined;
  getObjectSound(objectId: string): string | null | undefined;
  setObjectSound(objectId: string, sound: string | null): void;
  playSound(objectId: string, asset: string): void;
  playAnimation(objectId: string, clip: string): void;
  getPartPosition(objectId: string, partName: string): Position | undefined;
  getPartRotation(objectId: string, partName: string): number | undefined;
  getPartLight(
    objectId: string,
    partName: string,
  ): PartLight | null | undefined;
  setPartLight(
    objectId: string,
    partName: string,
    light: PartLight | null,
  ): void;
  findObjectsByTag(tag: string): readonly string[];
  getMissionTime(): number;
  solveMission(objectId: string): void;
  failMission(objectId: string, reason: string): void;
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
  startPartTurn(
    objectId: string,
    routineId: number | null,
    partName: string,
    angle: number,
    seconds: number,
  ): number;
  setObjectVisible(objectId: string, visible: boolean): void;
  removeObject(objectId: string): void;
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
  dispatchActionCall(call: ObjectActionCall): ActionCallOutcome;
  resumeWait(waiter: Waiter, value: unknown): void;
  cancelWaits(waitIds: readonly number[]): void;
  disableObject(objectId: string): void;
  dispose(): void;
}
