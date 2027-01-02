import {
  definitionFor,
  type ActionDeclaration,
  type Mission,
  type ObjectInstance,
  type PartLight,
  type Position,
  type PropertyValue,
} from "./mission.ts";

export interface PartState {
  readonly name: string;
  /** Position relative to its object, in meters. */
  readonly position: Position;
  /** Rotation around the vertical axis relative to its object, in degrees. 0 faces +Z, 90 faces +X. */
  readonly rotation: number;
  readonly model: string | null;
  readonly light: PartLight | null;
}

export interface ObjectState {
  readonly id: string;
  readonly definition: string;
  readonly name: string;
  readonly tags: readonly string[];
  readonly position: Position;
  /** Rotation around the vertical axis, in degrees. 0 faces +Z, 90 faces +X. */
  readonly rotation: number;
  readonly visible: boolean;
  readonly sound: string | null;
  readonly parts: Readonly<Record<string, PartState>>;
  readonly properties: Readonly<Record<string, PropertyValue>>;
  readonly available: Readonly<Record<string, boolean>>;
}

export type ActionTargetInspection =
  | { readonly status: "removed" }
  | { readonly status: "missing" }
  | { readonly status: "undeclared" }
  | {
      readonly status: "declared";
      readonly declaration: ActionDeclaration;
      readonly available: boolean;
      readonly disabled: boolean;
    };

export interface ObjectStore {
  readonly objectOrder: readonly string[];
  isInactive(objectId: string): boolean;
  definitionOf(objectId: string): string | undefined;
  lookup(objectId: string): ObjectState | undefined;
  /** Returns the ObjectState only if the object is still present in the Mission (not removed). */
  lookupPresent(objectId: string): ObjectState | undefined;
  inspectActionTarget(objectId: string, action: string): ActionTargetInspection;
  isActionAvailable(objectId: string, action: string): boolean;
  findByTag(tag: string): string[];
  updateObject(
    objectId: string,
    patch: Partial<Pick<ObjectState, "visible" | "sound">>,
  ): void;
  updatePart(
    objectId: string,
    partName: string,
    patch: Partial<Pick<PartState, "position" | "rotation" | "light">>,
  ): void;
  setActionAvailable(
    objectId: string,
    action: string,
    available: boolean,
  ): boolean;
  setAndroidPose(position: Position, rotation: number): void;
  removeObject(objectId: string): boolean;
  disableObject(objectId: string): boolean;
  /** Returns the current object list and marks it shared so subsequent mutations copy-on-write once per step. */
  snapshotObjects(): readonly ObjectState[];
  snapshotDisabled(): readonly string[];
  snapshotRemoved(): readonly ObjectState[];
}

function buildObjectState(
  mission: Mission,
  instance: ObjectInstance,
  positionOverride?: Position,
): ObjectState {
  const definition = definitionFor(mission, instance.definition);
  const parts: Record<string, PartState> = {};
  if (definition) {
    for (const [partName, partDef] of Object.entries(definition.parts)) {
      parts[partName] = {
        name: partName,
        position: { ...partDef.position },
        rotation: partDef.rotation,
        model: partDef.model,
        light: partDef.light ? { ...partDef.light } : null,
      };
    }
  }
  return {
    id: instance.id,
    definition: instance.definition,
    name: instance.name,
    tags: [...instance.tags],
    position: positionOverride
      ? { ...positionOverride }
      : { ...instance.position },
    rotation: instance.rotation,
    visible: instance.visible,
    sound: null,
    parts,
    properties: { ...instance.properties },
    available: { ...instance.available },
  };
}

export function createObjectStore(
  mission: Mission,
  androidId: string,
  initialAndroidPosition: Position,
): ObjectStore {
  const objectOrder = mission.objects.map((instance) => instance.id);
  const objectIndexById = new Map<string, number>();
  const definitionById = new Map<string, string>();
  let androidIndex = -1;

  let currentObjects: ObjectState[] = mission.objects.map((instance, index) => {
    objectIndexById.set(instance.id, index);
    definitionById.set(instance.id, instance.definition);
    if (instance.id === androidId) androidIndex = index;
    return buildObjectState(
      mission,
      instance,
      instance.id === androidId ? initialAndroidPosition : undefined,
    );
  });

  // Tracks whether `currentObjects` has been handed out in a SimulationState snapshot.
  // The first mutation after a snapshot clones the array once; later mutations in the same step reuse it.
  let objectsShared = false;
  const disabledObjects = new Set<string>();
  const removedObjects = new Map<string, ObjectState>();

  function ensureMutableObjects(): ObjectState[] {
    if (objectsShared) {
      currentObjects = currentObjects.slice();
      objectsShared = false;
    }
    return currentObjects;
  }

  function rebuildObjectIndices(): void {
    objectIndexById.clear();
    for (let i = 0; i < currentObjects.length; i++) {
      const obj = currentObjects[i]!;
      objectIndexById.set(obj.id, i);
      if (obj.id === androidId) androidIndex = i;
    }
  }

  function isInactive(objectId: string): boolean {
    return disabledObjects.has(objectId) || removedObjects.has(objectId);
  }

  function findDeclaredAction(objectId: string, action: string) {
    const index = objectIndexById.get(objectId);
    if (index === undefined) return undefined;
    const obj = currentObjects[index]!;
    const definition = definitionFor(mission, obj.definition);
    if (!definition || !Object.hasOwn(definition.actions, action)) {
      return undefined;
    }
    return { index, obj, declaration: definition.actions[action]! };
  }

  return {
    objectOrder,

    isInactive,

    definitionOf(objectId) {
      return definitionById.get(objectId);
    },

    lookup(objectId) {
      const index = objectIndexById.get(objectId);
      if (index !== undefined) return currentObjects[index];
      return removedObjects.get(objectId);
    },

    lookupPresent(objectId) {
      const index = objectIndexById.get(objectId);
      return index !== undefined ? currentObjects[index] : undefined;
    },

    inspectActionTarget(objectId, action) {
      if (!objectIndexById.has(objectId)) {
        return removedObjects.has(objectId)
          ? { status: "removed" }
          : { status: "missing" };
      }
      const found = findDeclaredAction(objectId, action);
      if (!found) return { status: "undeclared" };
      return {
        status: "declared",
        declaration: found.declaration,
        available: found.obj.available[action] === true,
        disabled: disabledObjects.has(objectId),
      };
    },

    isActionAvailable(objectId, action) {
      const found = findDeclaredAction(objectId, action);
      return found !== undefined && found.obj.available[action] === true;
    },

    findByTag(tag) {
      const matched: string[] = [];
      for (const obj of currentObjects) {
        if (obj.tags.includes(tag)) matched.push(obj.id);
      }
      return matched;
    },

    updateObject(objectId, patch) {
      if (isInactive(objectId)) return;
      const index = objectIndexById.get(objectId);
      if (index === undefined) return;
      const obj = currentObjects[index]!;
      if (
        (patch.visible === undefined || obj.visible === patch.visible) &&
        (patch.sound === undefined || obj.sound === patch.sound)
      ) {
        return;
      }
      const objects = ensureMutableObjects();
      objects[index] = {
        ...obj,
        ...patch,
      };
    },

    updatePart(objectId, partName, patch) {
      if (isInactive(objectId)) return;
      const index = objectIndexById.get(objectId);
      if (index === undefined) return;
      const obj = currentObjects[index];
      if (!obj) return;
      const part = obj.parts[partName];
      if (!part) return;

      const objects = ensureMutableObjects();
      objects[index] = {
        ...obj,
        parts: {
          ...obj.parts,
          [partName]: {
            ...part,
            ...patch,
          },
        },
      };
    },

    setActionAvailable(objectId, action, available) {
      if (isInactive(objectId)) return true;
      const found = findDeclaredAction(objectId, action);
      if (!found) return false;
      if (found.obj.available[action] === available) return true;
      const objects = ensureMutableObjects();
      objects[found.index] = {
        ...found.obj,
        available: {
          ...found.obj.available,
          [action]: available,
        },
      };
      return true;
    },

    setAndroidPose(position, rotation) {
      if (androidIndex < 0) return;
      const prev = currentObjects[androidIndex];
      if (!prev) return;
      if (
        prev.position.x === position.x &&
        prev.position.y === position.y &&
        prev.position.z === position.z &&
        prev.rotation === rotation
      ) {
        return;
      }
      const objects = ensureMutableObjects();
      objects[androidIndex] = {
        ...prev,
        position,
        rotation,
      };
    },

    removeObject(objectId) {
      if (isInactive(objectId) || objectId === androidId) return false;
      const index = objectIndexById.get(objectId);
      if (index === undefined) return false;
      removedObjects.set(objectId, currentObjects[index]!);
      const objects = ensureMutableObjects();
      objects.splice(index, 1);
      rebuildObjectIndices();
      return true;
    },

    disableObject(objectId) {
      if (disabledObjects.has(objectId)) return false;
      disabledObjects.add(objectId);
      return true;
    },

    snapshotObjects() {
      objectsShared = true;
      return currentObjects;
    },

    snapshotDisabled() {
      return [...disabledObjects];
    },

    snapshotRemoved() {
      return [...removedObjects.values()];
    },
  };
}
