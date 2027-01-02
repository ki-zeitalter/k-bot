import type { AssetEntry } from "../asset-catalog/index.ts";
import type { LogEntry } from "../simulation/index.ts";

export interface LoadedMissionSounds {
  readonly sounds: ReadonlyMap<string, AudioBuffer>;
  readonly failed: ReadonlySet<string>;
  readonly log: readonly LogEntry[];
}

const DECODE_SAMPLE_RATE = 44_100;

/** A sound that fails to load is undefined, with an error in the console. */
export async function loadSound(
  url: string,
  name: string,
  onError?: (message: string) => void,
): Promise<AudioBuffer | undefined> {
  // OfflineAudioContext decodes sounds before the first user gesture without an autoplay warning.
  const decoder = new OfflineAudioContext(1, 1, DECODE_SAMPLE_RATE);
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }
    const data = await response.arrayBuffer();
    return await decoder.decodeAudioData(data);
  } catch (error) {
    const message = `Failed to load sound "${name}" from ${url}`;
    console.error(`${message}:`, error);
    onError?.(message);
    return undefined;
  }
}

/** Loads only the sound Assets used by a Mission from the Asset catalog. */
export async function loadMissionSounds(
  names: Iterable<string>,
  catalog: ReadonlyMap<string, AssetEntry>,
): Promise<LoadedMissionSounds> {
  const uniqueNames = [...new Set(names)];
  const sounds = new Map<string, AudioBuffer>();
  const failed = new Set<string>();
  const log: LogEntry[] = [];

  await Promise.all(
    uniqueNames.map(async (name) => {
      const asset = catalog.get(name);
      if (asset?.kind !== "sound") {
        const message = `Failed to load sound "${name}": not found in asset catalog`;
        console.error(message);
        failed.add(name);
        log.push({ step: 0, kind: "error", text: message });
        return;
      }
      const buffer = await loadSound(asset.url, name, (message) => {
        log.push({ step: 0, kind: "error", text: message });
      });
      if (buffer) sounds.set(name, buffer);
      else failed.add(name);
    }),
  );

  return { sounds, failed, log };
}
