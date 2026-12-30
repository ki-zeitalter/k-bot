import landingSoundUrl from "../../assets/landing/landing.mp3?url&no-inline";
import stationHumSoundUrl from "../../assets/station-hum/station-hum.mp3?url&no-inline";
import type { SoundName } from "./types.ts";

export interface LoadedSounds {
  readonly landing: AudioBuffer | undefined;
  readonly stationHum: AudioBuffer | undefined;
}

const DECODE_SAMPLE_RATE = 44_100;

async function loadSound(
  decoder: BaseAudioContext,
  url: string,
  name: SoundName,
): Promise<AudioBuffer | undefined> {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }
    const data = await response.arrayBuffer();
    return await decoder.decodeAudioData(data);
  } catch (error) {
    console.error(`Failed to load sound "${name}" from ${url}:`, error);
    return undefined;
  }
}

export async function loadSounds(): Promise<LoadedSounds> {
  // OfflineAudioContext decodes sounds before the first user gesture without an autoplay warning.
  const decoder = new OfflineAudioContext(1, 1, DECODE_SAMPLE_RATE);
  const [landing, stationHum] = await Promise.all([
    loadSound(decoder, landingSoundUrl, "landing"),
    loadSound(decoder, stationHumSoundUrl, "station-hum"),
  ]);
  return { landing, stationHum };
}
