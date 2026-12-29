/** A sound as numbers from -1 to 1, one array of the same length per channel. */
export type SoundSamples = { sampleRate: number; channels: Float32Array[] };

/** The number of samples per channel. */
export const lengthOf = ({ channels }: SoundSamples) =>
  channels[0]?.length ?? 0;
