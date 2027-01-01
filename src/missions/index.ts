import { assetCatalog } from "../asset-catalog/index.ts";
import { readMission } from "../mission-files/index.ts";
import type { BuiltInMission } from "../page/types.ts";

export type { BuiltInMission } from "../page/types.ts";

const missionFiles = import.meta.glob<string>("../../missions/*.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

function loadBuiltInMissions(): readonly BuiltInMission[] {
  const loaded: BuiltInMission[] = [];
  for (const [path, raw] of Object.entries(missionFiles)) {
    const result = readMission(raw, { knownAssets: assetCatalog });
    if (!result.ok) {
      console.error(`Failed to read Mission "${path}":`, result.errors);
      continue;
    }
    loaded.push({ mission: result.mission, warnings: result.warnings });
  }
  return loaded.toSorted((a, b) =>
    a.mission.title.localeCompare(b.mission.title),
  );
}

/** Valid Missions from `missions/`, sorted by title. */
export const builtInMissions: readonly BuiltInMission[] = loadBuiltInMissions();
