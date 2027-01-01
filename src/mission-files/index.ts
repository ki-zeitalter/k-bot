import {
  definitionFor,
  type AmbientLightSpec,
  type Bounds,
  type FloorTile,
  type LogEntry,
  type MainLightSpec,
  type Mission,
  type MissionFloor,
  type MissionLight,
  type MissionOrigin,
  type TileRotation,
} from "../simulation/index.ts";
import { readDefinitions } from "./definitions.ts";
import { readObjects } from "./objects.ts";
import {
  isInteger,
  isNonEmptyString,
  isPlainObject,
  readNonEmptyField,
  readNonNegativeField,
  readPosition,
  readStringField,
  type JsonObject,
} from "./primitives.ts";

export const CURRENT_FORMAT_VERSION = 1;

export type ReadMissionResult =
  | {
      readonly ok: true;
      readonly mission: Mission;
      readonly warnings: readonly LogEntry[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly string[];
    };

export interface UsedAssets {
  readonly models: ReadonlySet<string>;
  readonly sounds: ReadonlySet<string>;
}

function isTileRotation(value: unknown): value is TileRotation {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

function readBounds(value: unknown, errors: string[]): Bounds | undefined {
  if (!isPlainObject(value)) {
    errors.push("bounds: must be an object");
    return undefined;
  }
  const { minX, minZ, maxX, maxZ } = value;
  if (
    !isInteger(minX) ||
    !isInteger(minZ) ||
    !isInteger(maxX) ||
    !isInteger(maxZ)
  ) {
    errors.push("bounds: minX, minZ, maxX, maxZ must be whole meters");
    return undefined;
  }
  if (minX >= maxX || minZ >= maxZ) {
    errors.push("bounds: minX must be less than maxX and minZ less than maxZ");
    return undefined;
  }
  return { minX, minZ, maxX, maxZ };
}

function readBasedOn(
  value: unknown,
  errors: string[],
): MissionOrigin | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) {
    errors.push("basedOn: must be an object");
    return undefined;
  }
  const id = readStringField(value["id"], "basedOn.id", errors);
  const title = readStringField(value["title"], "basedOn.title", errors);
  const author = readStringField(value["author"], "basedOn.author", errors);
  if (id === undefined || title === undefined || author === undefined) {
    return undefined;
  }
  return { id, title, author };
}

function readSurroundingsLight(
  value: unknown,
  errors: string[],
): AmbientLightSpec | undefined {
  if (!isPlainObject(value)) {
    errors.push("light.surroundings: must be an object");
    return undefined;
  }
  const color = readNonEmptyField(
    value["color"],
    "light.surroundings.color",
    errors,
  );
  const strength = readNonNegativeField(
    value["strength"],
    "light.surroundings.strength",
    errors,
  );
  return color !== undefined && strength !== undefined
    ? { color, strength }
    : undefined;
}

function readMainLight(
  value: unknown,
  errors: string[],
): MainLightSpec | undefined {
  if (!isPlainObject(value)) {
    errors.push("light.main: must be an object");
    return undefined;
  }
  const direction = readPosition(
    value["direction"],
    "light.main.direction",
    errors,
  );
  const color = readNonEmptyField(value["color"], "light.main.color", errors);
  const strength = readNonNegativeField(
    value["strength"],
    "light.main.strength",
    errors,
  );
  return direction && color !== undefined && strength !== undefined
    ? { direction, color, strength }
    : undefined;
}

function readLight(value: unknown, errors: string[]): MissionLight | undefined {
  if (!isPlainObject(value)) {
    errors.push("light: must be an object");
    return undefined;
  }
  const surroundings = readSurroundingsLight(value["surroundings"], errors);
  const main = readMainLight(value["main"], errors);
  return surroundings && main ? { surroundings, main } : undefined;
}

function readFloorTile(
  raw: unknown,
  path: string,
  errors: string[],
): FloorTile | undefined {
  if (!isPlainObject(raw)) {
    errors.push(`${path}: must be an object`);
    return undefined;
  }
  const { x, z, type, rotation } = raw;
  if (
    !isInteger(x) ||
    !isInteger(z) ||
    !isNonEmptyString(type) ||
    !isTileRotation(rotation)
  ) {
    errors.push(
      `${path}: x and z must be integers, type a string, rotation one of 0, 90, 180, 270`,
    );
    return undefined;
  }
  return { x, z, type, rotation };
}

function readFloor(value: unknown, errors: string[]): MissionFloor | undefined {
  if (!isPlainObject(value)) {
    errors.push("floor: must be an object");
    return undefined;
  }
  const type = readNonEmptyField(value["type"], "floor.type", errors);
  const rawTiles = value["tiles"];
  if (!Array.isArray(rawTiles)) {
    errors.push("floor.tiles: must be an array");
    return undefined;
  }
  const tiles: FloorTile[] = [];
  for (let i = 0; i < rawTiles.length; i++) {
    const tile = readFloorTile(rawTiles[i], `floor.tiles[${i}]`, errors);
    if (tile) tiles.push(tile);
  }
  return type ? { type, tiles } : undefined;
}

function parseMissionRoot(
  source: unknown,
): { readonly raw: JsonObject } | { readonly error: string } {
  let raw = source;
  if (typeof source === "string") {
    try {
      raw = JSON.parse(source);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { error: `Invalid JSON: ${detail}` };
    }
  }
  if (!isPlainObject(raw)) {
    return { error: "Mission file must be a JSON object" };
  }
  return { raw };
}

function checkFormatVersion(raw: JsonObject): string | undefined {
  const version = raw["formatVersion"];
  if (!isInteger(version)) return "formatVersion: must be an integer";
  if (version > CURRENT_FORMAT_VERSION) {
    return `formatVersion: version ${version} is newer than supported version ${CURRENT_FORMAT_VERSION}`;
  }
  if (version < CURRENT_FORMAT_VERSION) {
    return `formatVersion: unsupported older version ${version}`;
  }
  return undefined;
}

function readMetadata(
  raw: JsonObject,
  errors: string[],
):
  | {
      id: string;
      title: string;
      description: string;
      goal: string;
      author: string;
      basedOn?: MissionOrigin;
      backgroundSound?: string;
    }
  | undefined {
  const id = readNonEmptyField(raw["id"], "id", errors);
  const title = readNonEmptyField(raw["title"], "title", errors);
  const description = readStringField(
    raw["description"],
    "description",
    errors,
  );
  const goal = readStringField(raw["goal"], "goal", errors);
  const author = readStringField(raw["author"], "author", errors);
  const basedOn = readBasedOn(raw["basedOn"], errors);
  const rawSound = raw["backgroundSound"];
  const backgroundSound =
    rawSound === undefined || rawSound === null
      ? undefined
      : readNonEmptyField(rawSound, "backgroundSound", errors);

  if (
    id === undefined ||
    title === undefined ||
    description === undefined ||
    goal === undefined ||
    author === undefined
  ) {
    return undefined;
  }
  return {
    id,
    title,
    description,
    goal,
    author,
    ...(basedOn ? { basedOn } : {}),
    ...(backgroundSound ? { backgroundSound } : {}),
  };
}

/** Reads and validates a Mission file (JSON string or parsed object). */
export function readMission(source: unknown): ReadMissionResult {
  const parsed = parseMissionRoot(source);
  if ("error" in parsed) return { ok: false, errors: [parsed.error] };

  const versionError = checkFormatVersion(parsed.raw);
  if (versionError) return { ok: false, errors: [versionError] };

  const errors: string[] = [];
  const warnings: LogEntry[] = [];

  const meta = readMetadata(parsed.raw, errors);
  const bounds = readBounds(parsed.raw["bounds"], errors);
  const light = readLight(parsed.raw["light"], errors);
  const floor = readFloor(parsed.raw["floor"], errors);
  const definitions = readDefinitions(parsed.raw["definitions"], errors);
  const objects = readObjects(
    parsed.raw["objects"],
    definitions,
    errors,
    warnings,
  );

  if (errors.length > 0 || !meta || !bounds || !light || !floor) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    mission: {
      formatVersion: 1,
      ...meta,
      bounds,
      light,
      floor,
      definitions,
      objects,
    },
    warnings,
  };
}

/** Lists all Assets that must be loaded before starting a Mission. */
export function collectUsedAssets(mission: Mission): UsedAssets {
  const models = new Set<string>();
  const sounds = new Set<string>(["landing"]);

  if (mission.backgroundSound) sounds.add(mission.backgroundSound);

  const usedDefinitions = new Set(
    mission.objects.map((instance) => instance.definition),
  );
  for (const defId of usedDefinitions) {
    const def = definitionFor(mission, defId);
    if (!def) continue;
    for (const part of Object.values(def.parts)) {
      if (part.model) models.add(part.model);
    }
  }

  return { models, sounds };
}
