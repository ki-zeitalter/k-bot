/** A 3D point or vector in meters; x and z lie on the floor, y points up. */
export interface Position {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Unit direction on the ground along the x and z axes. */
export interface Direction {
  readonly x: number;
  readonly z: number;
}

/** Whole-meter horizontal edges of a Mission. */
export interface Bounds {
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
}

export interface MissionOrigin {
  readonly id: string;
  readonly title: string;
  readonly author: string;
}

export interface AmbientLightSpec {
  readonly color: string;
  readonly strength: number;
}

export interface MainLightSpec {
  readonly direction: Position;
  readonly color: string;
  readonly strength: number;
}

export interface MissionLight {
  readonly surroundings: AmbientLightSpec;
  readonly main: MainLightSpec;
}

export type TileRotation = 0 | 90 | 180 | 270;

export interface FloorTile {
  readonly x: number;
  readonly z: number;
  readonly type: string;
  readonly rotation: TileRotation;
}

export interface MissionFloor {
  readonly type: string;
  readonly tiles: readonly FloorTile[];
}

export interface FloorTypeSpec {
  readonly name: string;
  /** How far steps on this Floor Type carry relative to metal plate (ADR 0016). */
  readonly stepCarry: number;
}

export const DEFAULT_FLOOR_TYPE = "metal-plate";

/** Floor Types built into the game. */
export const FLOOR_TYPES: Readonly<Record<string, FloorTypeSpec>> = {
  "metal-plate": { name: "metal-plate", stepCarry: 1 },
  carpet: { name: "carpet", stepCarry: 0.35 },
  grating: { name: "grating", stepCarry: 1.6 },
};

export const KNOWN_FLOOR_TYPES: ReadonlySet<string> = new Set(
  Object.keys(FLOOR_TYPES),
);

export interface DefinitionOrigin {
  readonly name: string;
  readonly version: number;
}

export type ShapeKind = "box" | "wedge";

export interface ShapeDefinition {
  readonly kind: ShapeKind;
  readonly position: Position;
  readonly rotation: number;
  readonly size: Position;
}

export interface PartLight {
  readonly color: string;
  readonly strength: number;
  readonly range: number;
  readonly flashing: boolean;
}

export interface PartDefinition {
  readonly position: Position;
  readonly rotation: number;
  readonly model: string | null;
  readonly shapes: readonly ShapeDefinition[];
  readonly blocks: boolean;
  readonly blocksView: boolean;
  readonly walkable: boolean;
  readonly routesLeadThrough: boolean;
  readonly floorType: string | null;
  readonly light: PartLight | null;
}

export type PropertyValue =
  number | string | boolean | null | readonly string[];

export type PropertyDeclaration =
  | { readonly type: "number"; readonly default: number }
  | { readonly type: "text"; readonly default: string }
  | { readonly type: "yes/no"; readonly default: boolean }
  | {
      readonly type: "choice";
      readonly options: readonly string[];
      readonly default: string;
    }
  | { readonly type: "color"; readonly default: string }
  | { readonly type: "asset"; readonly default: string | null }
  | { readonly type: "reference"; readonly default: string | null }
  | { readonly type: "references"; readonly default: readonly string[] };

export interface ActionDeclaration {
  readonly label: string;
  readonly player: boolean;
  readonly available: boolean;
  readonly values: Readonly<Record<string, PropertyDeclaration>>;
}

export interface ObjectDefinition {
  readonly name: string;
  readonly origin?: DefinitionOrigin;
  readonly parts: Readonly<Record<string, PartDefinition>>;
  readonly builtIn: Readonly<Record<string, unknown>>;
  readonly properties: Readonly<Record<string, PropertyDeclaration>>;
  readonly actions: Readonly<Record<string, ActionDeclaration>>;
  readonly code: readonly string[];
}

/** Normalized Object Instance inside a loaded Mission (defaults already resolved from its definition). */
export interface ObjectInstance {
  readonly id: string;
  readonly definition: string;
  readonly name: string;
  readonly tags: readonly string[];
  readonly position: Position;
  /** Rotation around the vertical axis, in degrees. 0 faces +Z, 90 faces +X. */
  readonly rotation: number;
  readonly visible: boolean;
  readonly builtIn: Readonly<Record<string, unknown>>;
  readonly properties: Readonly<Record<string, PropertyValue>>;
  readonly available: Readonly<Record<string, boolean>>;
}

export interface Mission {
  readonly formatVersion: 1;
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly goal: string;
  readonly author: string;
  readonly basedOn?: MissionOrigin;
  readonly bounds: Bounds;
  readonly backgroundSound?: string;
  readonly light: MissionLight;
  readonly floor: MissionFloor;
  readonly definitions: Readonly<Record<string, ObjectDefinition>>;
  readonly objects: readonly ObjectInstance[];
}

export type LogKind =
  "info" | "event" | "action" | "refusal" | "warning" | "error" | "code";

export interface LogEntry {
  readonly step: number;
  readonly kind: LogKind;
  readonly text: string;
  readonly object?: string;
  readonly definition?: string;
  readonly line?: number;
}

/** The android's definition belongs to the game and is never stored in Mission files. */
export const ANDROID_DEFINITION_ID = "android";

export const ANDROID_DEFINITION: ObjectDefinition = {
  name: "Android",
  parts: {
    body: {
      position: { x: 0, y: 0, z: 0 },
      rotation: 0,
      model: "android",
      shapes: [],
      blocks: true,
      blocksView: false,
      walkable: false,
      routesLeadThrough: false,
      floorType: null,
      light: null,
    },
  },
  builtIn: {},
  properties: {},
  actions: {},
  code: [],
};

/** Returns the definition for an instance, including the built-in android definition. */
export function definitionFor(
  mission: Mission,
  definitionId: string,
): ObjectDefinition | undefined {
  if (definitionId === ANDROID_DEFINITION_ID) return ANDROID_DEFINITION;
  return mission.definitions[definitionId];
}
