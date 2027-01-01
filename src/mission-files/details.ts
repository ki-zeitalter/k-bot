import type { AssetKind } from "../asset-catalog/types.ts";
import {
  definitionFor,
  OBJECT_INTERFACE_NAMES,
  type LogEntry,
  type Mission,
  type ObjectDefinition,
  type PropertyDeclaration,
} from "../simulation/index.ts";

/** Catalog of existing Assets passed to `readMission` (accepts a Set of names or a Map with Asset kinds). */
export type KnownAssets =
  ReadonlySet<string> | ReadonlyMap<string, { readonly kind: AssetKind }>;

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
  return { found: true, kind: entry.kind };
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

function checkAssetDeclarations(
  declarations: Readonly<Record<string, PropertyDeclaration>>,
  describePlace: (name: string) => string,
  knownAssets: KnownAssets,
  warnings: LogEntry[],
  defContext: { readonly definition: string },
): void {
  for (const [name, decl] of Object.entries(declarations)) {
    if (decl.type === "asset" && decl.default !== null && decl.default !== "") {
      checkAssetReference(
        decl.default,
        undefined,
        describePlace(name),
        knownAssets,
        warnings,
        defContext,
      );
    }
  }
}

export function checkFloorTypes(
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
          text: `Unknown Floor Type "${part.floorType}" on Part "${partName}"`,
          definition: defId,
        });
      }
    }
  }
}

function checkDefinitionAssets(
  defId: string,
  def: ObjectDefinition,
  knownAssets: KnownAssets,
  warnings: LogEntry[],
): void {
  const defContext = { definition: defId };
  for (const [partName, part] of Object.entries(def.parts)) {
    if (part.model !== null) {
      checkAssetReference(
        part.model,
        "model",
        `Part "${partName}"`,
        knownAssets,
        warnings,
        defContext,
      );
    }
  }
  checkAssetDeclarations(
    def.properties,
    (propName) => `Property "${propName}" default`,
    knownAssets,
    warnings,
    defContext,
  );
  for (const [actionName, action] of Object.entries(def.actions)) {
    checkAssetDeclarations(
      action.values,
      (valueName) =>
        `Object Action "${actionName}" value "${valueName}" default`,
      knownAssets,
      warnings,
      defContext,
    );
  }
}

function checkInstanceAssets(
  mission: Mission,
  knownAssets: KnownAssets,
  warnings: LogEntry[],
): void {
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
          `Property "${propName}"`,
          knownAssets,
          warnings,
          { object: instance.id, definition: instance.definition },
        );
      }
    }
  }
}

export function checkPropertyInterfaceCollisions(
  mission: Mission,
  warnings: LogEntry[],
): void {
  for (const [defId, def] of Object.entries(mission.definitions)) {
    for (const propName of Object.keys(def.properties)) {
      if (OBJECT_INTERFACE_NAMES.has(propName)) {
        warnings.push({
          step: 0,
          kind: "warning",
          text: `Own Property "${propName}" has the same name as part of the Object Code interface; the Property wins`,
          definition: defId,
        });
      }
    }
  }
}

export function checkAssets(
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
    checkDefinitionAssets(defId, def, knownAssets, warnings);
  }
  checkInstanceAssets(mission, knownAssets, warnings);
}
