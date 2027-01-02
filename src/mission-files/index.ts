import type { AssetKind } from "../asset-catalog/types.ts";
import {
  DEFAULT_MISSION_LIGHT,
  definitionFor,
  isTileInBounds,
  KNOWN_FLOOR_TYPES,
  resolveFloorType,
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
import {
  checkAssets,
  checkFloorTypes,
  checkPropertyInterfaceCollisions,
  type KnownAssets,
} from "./details.ts";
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

export type { AssetKind } from "../asset-catalog/types.ts";
export type { KnownAssets } from "./details.ts";
export { writeMission } from "./write.ts";

export const CURRENT_FORMAT_VERSION = 1;

/** Converts a raw Mission JSON object from version `v` to version `v + 1`. */
export type FormatConverter = (raw: JsonObject) => JsonObject;

/** Step-by-step format converters, keyed by the version they convert from. */
export type FormatConverters = Readonly<Record<number, FormatConverter>>;

/** Built-in converters for older Mission file formats (currently only version 1 exists). */
const FORMAT_CONVERTERS: FormatConverters = {};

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
  readonly textures: ReadonlySet<string>;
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
  if (value === undefined) return DEFAULT_MISSION_LIGHT;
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

function runFormatStep(
  current: JsonObject,
  version: number,
  converters: FormatConverters,
): { readonly raw: JsonObject } | { readonly error: string } {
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
  return { raw: { ...converted, formatVersion: nextVersion } };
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
  let current = raw;
  for (let version = rawVersion; version < CURRENT_FORMAT_VERSION; version++) {
    const step = runFormatStep(current, version, converters);
    if ("error" in step) return step;
    current = step.raw;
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
  checkPropertyInterfaceCollisions(mission, warnings);
  if (options.knownAssets) {
    checkAssets(mission, options.knownAssets, warnings);
  }

  return {
    ok: true,
    mission,
    warnings,
  };
}

function readQuotedLiteral(
  source: string,
  start: number,
): { readonly nextIndex: number; readonly text: string | null } {
  const quote = source[start]!;
  let text = "";
  let interpolated = false;
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (quote === "`" && ch === "$" && source[i + 1] === "{") {
      interpolated = true;
    }
    if (ch === quote) {
      return {
        nextIndex: i + 1,
        text: !interpolated && text.length > 0 ? text : null,
      };
    }
    text += ch;
    i += 1;
  }
  return { nextIndex: i, text: null };
}

/** Extracts plain string and template literals from Object Code, skipping comments. */
function extractStringLiterals(source: string): string[] {
  const literals: string[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      const nl = source.indexOf("\n", i + 2);
      i = nl < 0 ? source.length : nl + 1;
    } else if (ch === "/" && next === "*") {
      const close = source.indexOf("*/", i + 2);
      i = close < 0 ? source.length : close + 2;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      const quoted = readQuotedLiteral(source, i);
      if (quoted.text !== null) literals.push(quoted.text);
      i = quoted.nextIndex;
    } else {
      i += 1;
    }
  }
  return literals;
}

type AssetCatalogLookup = ReadonlyMap<string, { readonly kind: AssetKind }>;

interface MutableUsedAssets {
  readonly models: Set<string>;
  readonly sounds: Set<string>;
  readonly textures: Set<string>;
}

function addKnownAsset(
  name: string,
  catalog: AssetCatalogLookup,
  used: MutableUsedAssets,
): void {
  const entry = catalog.get(name);
  if (entry?.kind === "model") used.models.add(name);
  else if (entry?.kind === "sound") used.sounds.add(name);
  else if (entry?.kind === "image") used.textures.add(name);
}

function collectDefinitionAssets(
  def: NonNullable<ReturnType<typeof definitionFor>>,
  knownAssets: AssetCatalogLookup | undefined,
  used: MutableUsedAssets,
): void {
  for (const part of Object.values(def.parts)) {
    if (part.model) used.models.add(part.model);
  }
  if (!knownAssets) return;
  for (const action of Object.values(def.actions)) {
    for (const decl of Object.values(action.values)) {
      if (decl.type === "asset" && decl.default) {
        addKnownAsset(decl.default, knownAssets, used);
      }
    }
  }
  if (def.code.length > 0) {
    for (const literal of extractStringLiterals(def.code.join("\n"))) {
      addKnownAsset(literal, knownAssets, used);
    }
  }
}

function collectInstancePropertyAssets(
  mission: Mission,
  knownAssets: AssetCatalogLookup,
  used: MutableUsedAssets,
): void {
  for (const instance of mission.objects) {
    const def = definitionFor(mission, instance.definition);
    if (!def) continue;
    for (const [propName, decl] of Object.entries(def.properties)) {
      if (decl.type !== "asset") continue;
      const value = instance.properties[propName];
      if (typeof value === "string" && value.length > 0) {
        addKnownAsset(value, knownAssets, used);
      }
    }
  }
}

function collectFloorTextures(mission: Mission, textures: Set<string>): void {
  const { bounds, floor } = mission;
  const totalTiles =
    Math.max(0, bounds.maxX - bounds.minX) *
    Math.max(0, bounds.maxZ - bounds.minZ);
  if (totalTiles === 0) return;

  const overrides = new Map<string, string>();
  for (const tile of floor.tiles) {
    if (!isTileInBounds(tile, bounds)) continue;
    overrides.set(
      `${tile.x},${tile.z}`,
      resolveFloorType(tile.type, floor.type).texture,
    );
  }
  if (overrides.size < totalTiles) {
    textures.add(resolveFloorType(floor.type).texture);
  }
  for (const texture of overrides.values()) {
    textures.add(texture);
  }
}

/** Lists all Assets that must be loaded before starting a Mission. */
export function collectUsedAssets(
  mission: Mission,
  knownAssets?: AssetCatalogLookup,
): UsedAssets {
  const used: MutableUsedAssets = {
    models: new Set<string>(),
    sounds: new Set<string>(["landing"]),
    textures: new Set<string>(),
  };

  if (mission.backgroundSound) used.sounds.add(mission.backgroundSound);
  collectFloorTextures(mission, used.textures);

  const usedDefinitions = new Set(
    mission.objects.map((instance) => instance.definition),
  );
  for (const defId of usedDefinitions) {
    const def = definitionFor(mission, defId);
    if (def) collectDefinitionAssets(def, knownAssets, used);
  }
  if (knownAssets) {
    collectInstancePropertyAssets(mission, knownAssets, used);
  }

  return used;
}
