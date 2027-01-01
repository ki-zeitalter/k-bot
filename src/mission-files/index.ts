import {
  definitionFor,
  KNOWN_FLOOR_TYPES,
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
import { formatJsonSyntaxError } from "./json-error.ts";
import { readObjects } from "./objects.ts";
import {
  isInteger,
  isPlainObject,
  readIntegerField,
  readNonEmptyField,
  readNonNegativeField,
  readPosition,
  readStringField,
  type JsonObject,
} from "./primitives.ts";

export { writeMission } from "./write.ts";

export const CURRENT_FORMAT_VERSION = 1;

/** Converts a raw Mission JSON object from version `v` to version `v + 1`. */
export type FormatConverter = (raw: JsonObject) => JsonObject;

/** Step-by-step format converters, keyed by the version they convert from. */
export type FormatConverters = Readonly<Record<number, FormatConverter>>;

/** Built-in converters for older Mission file formats (currently only version 1 exists). */
const FORMAT_CONVERTERS: FormatConverters = {};

export type AssetKind = "model" | "sound" | "image";

/** Catalog of existing Assets passed to `readMission` (accepts a Set of names or a Map with Asset kinds). */
export type KnownAssets =
  | ReadonlySet<string>
  | ReadonlyMap<string, AssetKind | { readonly kind: AssetKind }>;

export interface ReadMissionOptions {
  /** Override step-by-step converters (used to test older format conversion). */
  readonly converters?: FormatConverters;
  /** Known Assets in the game; when supplied, missing Assets are logged as warnings. */
  readonly knownAssets?: KnownAssets;
  /** Known Floor Types in the game; defaults to the built-in Floor Types. */
  readonly knownFloorTypes?: ReadonlySet<string>;
}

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
  const minX = readIntegerField(value["minX"], "bounds.minX", errors);
  const minZ = readIntegerField(value["minZ"], "bounds.minZ", errors);
  const maxX = readIntegerField(value["maxX"], "bounds.maxX", errors);
  const maxZ = readIntegerField(value["maxZ"], "bounds.maxZ", errors);
  if (
    minX === undefined ||
    minZ === undefined ||
    maxX === undefined ||
    maxZ === undefined
  ) {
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
  const x = readIntegerField(raw["x"], `${path}.x`, errors);
  const z = readIntegerField(raw["z"], `${path}.z`, errors);
  const type = readNonEmptyField(raw["type"], `${path}.type`, errors);
  const rotation = raw["rotation"];
  if (!isTileRotation(rotation)) {
    errors.push(`${path}.rotation: must be one of 0, 90, 180, 270`);
    return undefined;
  }
  if (x === undefined || z === undefined || type === undefined) {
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
      return { error: formatJsonSyntaxError(source, error) };
    }
  }
  if (!isPlainObject(raw)) {
    return { error: "root: Mission file must be a JSON object" };
  }
  return { raw };
}

function convertToCurrentFormat(
  raw: JsonObject,
  converters: FormatConverters,
): { readonly raw: JsonObject } | { readonly error: string } {
  const rawVersion = raw["formatVersion"];
  if (!isInteger(rawVersion)) {
    return { error: "formatVersion: must be an integer" };
  }
  if (rawVersion > CURRENT_FORMAT_VERSION) {
    return {
      error: `formatVersion: version ${rawVersion} is newer than supported version ${CURRENT_FORMAT_VERSION}`,
    };
  }
  let version = rawVersion;
  let current = raw;
  while (version < CURRENT_FORMAT_VERSION) {
    const convert = converters[version];
    if (!convert) {
      return { error: `formatVersion: unsupported older version ${version}` };
    }
    const nextVersion = version + 1;
    let converted: unknown;
    try {
      converted = convert(current);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        error: `formatVersion: failed to convert from version ${version} to ${nextVersion}: ${detail}`,
      };
    }
    if (!isPlainObject(converted)) {
      return {
        error: `formatVersion: converter for version ${version} did not return an object`,
      };
    }
    if (
      converted["formatVersion"] !== undefined &&
      converted["formatVersion"] !== nextVersion
    ) {
      return {
        error: `formatVersion: converter for version ${version} produced unexpected formatVersion ${JSON.stringify(converted["formatVersion"])}`,
      };
    }
    current = { ...converted, formatVersion: nextVersion };
    version = nextVersion;
  }
  return { raw: current };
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

function lookupAsset(
  knownAssets: KnownAssets,
  name: string,
):
  | { readonly found: false }
  | { readonly found: true; readonly kind?: AssetKind } {
  if (!("get" in knownAssets)) {
    return knownAssets.has(name) ? { found: true } : { found: false };
  }
  const entry = knownAssets.get(name);
  if (entry === undefined) return { found: false };
  return {
    found: true,
    kind: typeof entry === "string" ? entry : entry.kind,
  };
}

function checkAssetReference(
  name: string,
  expectedKind: AssetKind | undefined,
  place: string,
  knownAssets: KnownAssets,
  warnings: LogEntry[],
  context?: { readonly object?: string; readonly definition?: string },
): void {
  const result = lookupAsset(knownAssets, name);
  if (!result.found) {
    const label = expectedKind ? `${expectedKind} Asset` : "Asset";
    warnings.push({
      step: 0,
      kind: "warning",
      text: `Unknown ${label} "${name}" in ${place}`,
      ...context,
    });
    return;
  }
  if (
    expectedKind !== undefined &&
    result.kind !== undefined &&
    result.kind !== expectedKind
  ) {
    warnings.push({
      step: 0,
      kind: "warning",
      text: `Asset "${name}" in ${place} is a ${result.kind}, expected a ${expectedKind}`,
      ...context,
    });
  }
}

function checkFloorTypes(
  mission: Mission,
  knownFloorTypes: ReadonlySet<string>,
  warnings: LogEntry[],
): void {
  if (!knownFloorTypes.has(mission.floor.type)) {
    warnings.push({
      step: 0,
      kind: "warning",
      text: `Unknown Floor Type "${mission.floor.type}" in floor.type`,
    });
  }
  for (let i = 0; i < mission.floor.tiles.length; i++) {
    const tile = mission.floor.tiles[i]!;
    if (!knownFloorTypes.has(tile.type)) {
      warnings.push({
        step: 0,
        kind: "warning",
        text: `Unknown Floor Type "${tile.type}" in floor.tiles[${i}]`,
      });
    }
  }
  for (const [defId, def] of Object.entries(mission.definitions)) {
    for (const [partName, part] of Object.entries(def.parts)) {
      if (part.floorType !== null && !knownFloorTypes.has(part.floorType)) {
        warnings.push({
          step: 0,
          kind: "warning",
          text: `Unknown Floor Type "${part.floorType}" on part "${partName}"`,
          definition: defId,
        });
      }
    }
  }
}

function checkAssets(
  mission: Mission,
  knownAssets: KnownAssets,
  warnings: LogEntry[],
): void {
  if (mission.backgroundSound) {
    checkAssetReference(
      mission.backgroundSound,
      "sound",
      "backgroundSound",
      knownAssets,
      warnings,
    );
  }
  for (const [defId, def] of Object.entries(mission.definitions)) {
    const defContext = { definition: defId };
    for (const [partName, part] of Object.entries(def.parts)) {
      if (part.model !== null) {
        checkAssetReference(
          part.model,
          "model",
          `part "${partName}"`,
          knownAssets,
          warnings,
          defContext,
        );
      }
    }
    for (const [propName, decl] of Object.entries(def.properties)) {
      if (
        decl.type === "asset" &&
        decl.default !== null &&
        decl.default !== ""
      ) {
        checkAssetReference(
          decl.default,
          undefined,
          `property "${propName}" default`,
          knownAssets,
          warnings,
          defContext,
        );
      }
    }
    for (const [actionName, action] of Object.entries(def.actions)) {
      for (const [valueName, decl] of Object.entries(action.values)) {
        if (
          decl.type === "asset" &&
          decl.default !== null &&
          decl.default !== ""
        ) {
          checkAssetReference(
            decl.default,
            undefined,
            `action "${actionName}" value "${valueName}" default`,
            knownAssets,
            warnings,
            defContext,
          );
        }
      }
    }
  }
  for (const instance of mission.objects) {
    const def = definitionFor(mission, instance.definition);
    if (!def) continue;
    for (const [propName, decl] of Object.entries(def.properties)) {
      if (decl.type !== "asset") continue;
      const value = instance.properties[propName];
      if (typeof value === "string" && value !== "" && value !== decl.default) {
        checkAssetReference(
          value,
          undefined,
          `property "${propName}"`,
          knownAssets,
          warnings,
          { object: instance.id, definition: instance.definition },
        );
      }
    }
  }
}

/** Reads, converts if older, and validates a Mission file (JSON string or parsed object). */
export function readMission(
  source: unknown,
  options: ReadMissionOptions = {},
): ReadMissionResult {
  const parsed = parseMissionRoot(source);
  if ("error" in parsed) return { ok: false, errors: [parsed.error] };

  const converted = convertToCurrentFormat(
    parsed.raw,
    options.converters ?? FORMAT_CONVERTERS,
  );
  if ("error" in converted) return { ok: false, errors: [converted.error] };
  const raw = converted.raw;

  const errors: string[] = [];
  const warnings: LogEntry[] = [];

  const meta = readMetadata(raw, errors);
  const bounds = readBounds(raw["bounds"], errors);
  const light = readLight(raw["light"], errors);
  const floor = readFloor(raw["floor"], errors);
  const definitions = readDefinitions(raw["definitions"], errors);
  const objects = readObjects(raw["objects"], definitions, errors, warnings);

  if (errors.length > 0 || !meta || !bounds || !light || !floor) {
    return { ok: false, errors };
  }

  const mission: Mission = {
    formatVersion: 1,
    ...meta,
    bounds,
    light,
    floor,
    definitions,
    objects,
  };

  checkFloorTypes(
    mission,
    options.knownFloorTypes ?? KNOWN_FLOOR_TYPES,
    warnings,
  );
  if (options.knownAssets) {
    checkAssets(mission, options.knownAssets, warnings);
  }

  return {
    ok: true,
    mission,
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
