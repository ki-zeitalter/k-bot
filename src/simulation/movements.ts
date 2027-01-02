import type { Position } from "./mission.ts";
import type {
  ActivePartMovement,
  ActiveWait,
  PartialPosition,
  Waiter,
} from "./object-code.ts";
import type { ObjectStore, PartState } from "./object-store.ts";
import { STEPS_PER_SECOND } from "./step-clock.ts";

export interface CompletedWait {
  readonly waiter: Waiter;
  readonly value: unknown;
}

export interface StartedPartMovement {
  readonly waitId: number;
  readonly replaced?: Waiter;
}

export interface MovementTracker {
  readonly nextWaitId: number;
  startWait(
    objectId: string,
    routineId: number | null,
    seconds: number,
  ): number;
  startPartMove(
    objectId: string,
    routineId: number | null,
    partName: string,
    partialTarget: PartialPosition,
    seconds: number,
  ): StartedPartMovement;
  startPartTurn(
    objectId: string,
    routineId: number | null,
    partName: string,
    angle: number,
    seconds: number,
  ): StartedPartMovement;
  cancelMatching(predicate: (entry: Waiter) => boolean): number[];
  advance(): readonly CompletedWait[];
  snapshotMovements(): readonly ActivePartMovement[];
  snapshotWaits(): readonly ActiveWait[];
}

function stepsForSeconds(seconds: number): number {
  return Math.max(1, Math.round(seconds * STEPS_PER_SECOND));
}

/** The position at the fraction `t` of the way from `start` to `target`. */
export function lerpPosition(
  start: Position,
  target: Position,
  t: number,
): Position {
  return {
    x: start.x + (target.x - start.x) * t,
    y: start.y + (target.y - start.y) * t,
    z: start.z + (target.z - start.z) * t,
  };
}

function cloneMovements(
  items: readonly ActivePartMovement[],
): ActivePartMovement[] {
  return items.map((m) =>
    m.kind === "move"
      ? { ...m, start: { ...m.start }, target: { ...m.target } }
      : { ...m },
  );
}

function cloneWaits(items: readonly ActiveWait[]): ActiveWait[] {
  return items.map((w) => ({ ...w }));
}

function removeMatching<T extends Waiter>(
  items: readonly T[],
  predicate: (entry: Waiter) => boolean,
): { kept: T[]; removedWaitIds: number[] } {
  const kept: T[] = [];
  const removedWaitIds: number[] = [];
  for (const item of items) {
    if (predicate(item)) removedWaitIds.push(item.waitId);
    else kept.push(item);
  }
  return { kept, removedWaitIds };
}

export function createMovementTracker(objects: ObjectStore): MovementTracker {
  let movements: ActivePartMovement[] = [];
  let waits: ActiveWait[] = [];
  let nextWaitId = 1;

  function startPartMovement(
    objectId: string,
    partName: string,
    build: (waitId: number, part: PartState) => ActivePartMovement,
  ): StartedPartMovement {
    const waitId = nextWaitId++;
    if (objects.isInactive(objectId)) return { waitId };

    const part = objects.lookupPresent(objectId)?.parts[partName];
    if (!part) return { waitId };

    // A new movement on the same Part replaces the old one, resolving the old waiter with false.
    let replaced: Waiter | undefined;
    const existingIndex = movements.findIndex(
      (m) => m.objectId === objectId && m.partName === partName,
    );
    if (existingIndex >= 0) {
      replaced = movements[existingIndex]!;
      movements.splice(existingIndex, 1);
    }

    movements.push(build(waitId, part));
    return replaced ? { waitId, replaced } : { waitId };
  }

  return {
    get nextWaitId() {
      return nextWaitId;
    },

    startWait(objectId, routineId, seconds) {
      const waitId = nextWaitId++;
      if (!objects.isInactive(objectId)) {
        waits.push({
          waitId,
          objectId,
          routineId,
          remainingSteps: stepsForSeconds(seconds),
        });
      }
      return waitId;
    },

    startPartMove(objectId, routineId, partName, partialTarget, seconds) {
      return startPartMovement(objectId, partName, (waitId, part) => {
        const start: Position = { ...part.position };
        return {
          kind: "move",
          waitId,
          objectId,
          routineId,
          partName,
          start,
          target: {
            x: partialTarget.x ?? start.x,
            y: partialTarget.y ?? start.y,
            z: partialTarget.z ?? start.z,
          },
          elapsedSteps: 0,
          totalSteps: stepsForSeconds(seconds),
        };
      });
    },

    startPartTurn(objectId, routineId, partName, angle, seconds) {
      return startPartMovement(objectId, partName, (waitId, part) => ({
        kind: "turn",
        waitId,
        objectId,
        routineId,
        partName,
        start: part.rotation,
        target: angle,
        elapsedSteps: 0,
        totalSteps: stepsForSeconds(seconds),
      }));
    },

    cancelMatching(predicate) {
      const nextWaits = removeMatching(waits, predicate);
      waits = nextWaits.kept;

      const nextMovements = removeMatching(movements, predicate);
      movements = nextMovements.kept;

      return [...nextWaits.removedWaitIds, ...nextMovements.removedWaitIds];
    },

    advance() {
      const completed: CompletedWait[] = [];

      const nextMovements: ActivePartMovement[] = [];
      for (const move of movements) {
        if (objects.isInactive(move.objectId)) continue;
        const elapsedSteps = move.elapsedSteps + 1;
        const finished = elapsedSteps >= move.totalSteps;
        if (move.kind === "move") {
          const position = finished
            ? { ...move.target }
            : lerpPosition(
                move.start,
                move.target,
                elapsedSteps / move.totalSteps,
              );
          objects.updatePart(move.objectId, move.partName, { position });
        } else {
          const rotation = finished
            ? move.target
            : move.start +
              (move.target - move.start) * (elapsedSteps / move.totalSteps);
          objects.updatePart(move.objectId, move.partName, { rotation });
        }

        if (finished) {
          completed.push({ waiter: move, value: true });
        } else {
          nextMovements.push({ ...move, elapsedSteps });
        }
      }
      movements = nextMovements;

      const nextWaits: ActiveWait[] = [];
      for (const entry of waits) {
        if (objects.isInactive(entry.objectId)) continue;
        const remainingSteps = entry.remainingSteps - 1;
        if (remainingSteps <= 0) {
          completed.push({ waiter: entry, value: undefined });
        } else {
          nextWaits.push({ ...entry, remainingSteps });
        }
      }
      waits = nextWaits;

      return completed;
    },

    snapshotMovements() {
      return cloneMovements(movements);
    },

    snapshotWaits() {
      return cloneWaits(waits);
    },
  };
}
