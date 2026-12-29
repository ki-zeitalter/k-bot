// What can be measured about a sound, for agents, who cannot hear it.
import { lengthOf, type SoundSamples } from "./sound-samples.ts";

const toDecibels = (amplitude: number) => 20 * Math.log10(amplitude);
const powerToDecibels = (power: number) => 10 * Math.log10(power);

/** Quieter than this, a sound counts as silence. */
const SILENCE = 10 ** (-60 / 20);

const sum = (values: Iterable<number>) => {
  let total = 0;
  for (const value of values) total += value;
  return total;
};

const mean = (values: readonly number[]) => sum(values) / values.length;

/** The mean of the squares, the same as the square of the RMS level. */
function measurePower(channels: Float32Array[], start: number, end: number) {
  const powers = channels.map((channel) => {
    const part = channel.subarray(Math.max(0, start), end);
    return sum(part.map((value) => value ** 2)) / part.length;
  });
  return mean(powers);
}

export function measurePeak({ channels }: SoundSamples): number {
  let peak = 0;
  for (const channel of channels)
    for (const value of channel) peak = Math.max(peak, Math.abs(value));
  return toDecibels(peak);
}

type Filter = { b: [number, number, number]; a: [number, number] };

/**
 * The two filters of ITU-R BS.1770, which imitate how loud people hear low and high tones. The
 * standard lists them for 48 kHz only. These formulas give the same ones for every sample rate.
 */
function createLoudnessFilters(sampleRate: number): Filter[] {
  const design = (frequency: number, q: number) => {
    const k = Math.tan((Math.PI * frequency) / sampleRate);
    const a0 = 1 + k / q + k ** 2;
    const a: Filter["a"] = [(2 * (k ** 2 - 1)) / a0, (1 - k / q + k ** 2) / a0];
    return { k, q, a0, a };
  };
  const shelf = design(1681.974450955533, 0.7071752369554196);
  const gain = 10 ** (3.999843853973347 / 20);
  const middle = (gain ** 0.4996667741545416 * shelf.k) / shelf.q;
  const highPass = design(38.13547087602444, 0.5003270373238773);
  return [
    {
      b: [
        (gain + middle + shelf.k ** 2) / shelf.a0,
        (2 * (shelf.k ** 2 - gain)) / shelf.a0,
        (gain - middle + shelf.k ** 2) / shelf.a0,
      ],
      a: shelf.a,
    },
    { b: [1, -2, 1], a: highPass.a },
  ];
}

function applyFilter(samples: Float32Array, { b, a }: Filter): Float32Array {
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return samples.map((x) => {
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    [x2, x1, y2, y1] = [x1, x, y1, y];
    return y;
  });
}

const toLoudness = (power: number) => -0.691 + powerToDecibels(power);

/** The integrated loudness of ITU-R BS.1770 in LUFS. Pauses do not count. Missing if all is quiet. */
export function measureLoudness(sound: SoundSamples): number | undefined {
  const { sampleRate, channels } = sound;
  const filters = createLoudnessFilters(sampleRate);
  const heard = channels.map((channel) => filters.reduce(applyFilter, channel));
  // The standard measures blocks of 0.4 s, one every 0.1 s. A shorter sound is one block.
  const length = lengthOf(sound);
  const block = Math.min(length, Math.round(0.4 * sampleRate));
  const distance = Math.round(0.1 * sampleRate);
  const starts: number[] = [];
  for (let start = 0; start < length - block; start += distance)
    starts.push(start);
  // The standard leaves out a rest at the end, but a short sound may have its loudest part there.
  starts.push(length - block);
  const audible = starts
    // The standard adds up the channels.
    .map((start) => measurePower(heard, start, start + block) * channels.length)
    .filter((power) => toLoudness(power) > -70);
  if (audible.length === 0) return undefined;
  const gate = toLoudness(mean(audible)) - 10;
  return toLoudness(mean(audible.filter((power) => toLoudness(power) > gate)));
}

const isAudible = (value: number) => Math.abs(value) > SILENCE;

/** The first and the last sample that are not silent. Missing if all are. */
function findAudible({ channels }: SoundSamples) {
  const starts = channels
    .map((channel) => channel.findIndex(isAudible))
    .filter((index) => index >= 0);
  if (starts.length === 0) return undefined;
  return {
    first: Math.min(...starts),
    last: Math.max(
      ...channels.map((channel) => channel.findLastIndex(isAudible)),
    ),
  };
}

/** Seconds of silence at both ends. Missing if there is nothing else. */
export function measureSilence(sound: SoundSamples) {
  const audible = findAudible(sound);
  if (!audible) return undefined;
  return {
    start: audible.first / sound.sampleRate,
    end: (lengthOf(sound) - 1 - audible.last) / sound.sampleRate,
  };
}

/** This much below the level of the whole sound, in dB, a part of it seems to be over. */
const FADED = 20;

/** The level of the sound without the silence around it, in dB. */
function measureLevel(sound: SoundSamples): number {
  const { first, last } = findAudible(sound) ?? { first: 0, last: 0 };
  return powerToDecibels(measurePower(sound.channels, first, last + 1));
}

/** The levels of all parts of this length, in dB. Silence has the same level everywhere. */
function measureLevels(sound: SoundSamples, seconds: number): number[] {
  const length = Math.round(seconds * sound.sampleRate);
  const count = Math.max(1, Math.floor(lengthOf(sound) / length));
  return Array.from({ length: count }, (_level, index) => {
    const start = index * length;
    const power = measurePower(sound.channels, start, start + length);
    return powerToDecibels(Math.max(power, SILENCE ** 2));
  });
}

/** Where the sound becomes quieter for the last time, if it ends quietly, in seconds. */
export function findFadeOut(sound: SoundSamples) {
  const { sampleRate, channels } = sound;
  const audible = findAudible(sound);
  if (!audible) return undefined;
  const end = audible.last + 1;
  // Long enough for a whole period of a low hum.
  const part = Math.round(0.02 * sampleRate);
  const measure = (from: number) =>
    powerToDecibels(measurePower(channels, from, from + part));
  const level = measureLevel(sound);
  if (measure(end - part) > level - FADED) return undefined;
  let start = end - part;
  let faded = start;
  while (start > audible.first && measure(start - part) < level - 3) {
    start -= part;
    if (measure(start) < level - FADED) faded = start;
  }
  // A sound that stops at once takes a moment, too, and may leave a faint noise.
  if (faded - start < 0.05 * sampleRate) return undefined;
  return { start: start / sampleRate, end: end / sampleRate };
}

/** How sharply the curve bends at a sample. */
const bendAt = (samples: Float32Array, index: number) =>
  Math.abs(
    (samples[index - 1] ?? 0) -
      2 * (samples[index] ?? 0) +
      (samples[index + 1] ?? 0),
  );

/** Whether the curve bends far more where the end meets the start than in the sound around it. */
function hasClick(channel: Float32Array, sampleRate: number): boolean {
  const near = Math.min(
    Math.round(0.05 * sampleRate),
    Math.floor(channel.length / 2),
  );
  const seam = new Float32Array(2 * near);
  seam.set(channel.subarray(channel.length - near));
  seam.set(channel.subarray(0, near), near);
  let peak = 0;
  let usual = 0;
  let atSeam = 0;
  seam.forEach((value, index) => {
    peak = Math.max(peak, Math.abs(value));
    if (index === 0 || index === seam.length - 1) return;
    const bend = bendAt(seam, index);
    if (index === near - 1 || index === near) atSeam = Math.max(atSeam, bend);
    else usual = Math.max(usual, bend);
  });
  return atSeam > 2 * usual && atSeam > 0.01 * peak;
}

/** Lengths of the pauses, in seconds: at the seam of a loop, and the longest one elsewhere. */
function measurePauses(sound: SoundSamples) {
  const seconds = 0.01;
  const level = measureLevel(sound);
  const levels = measureLevels(sound, seconds);
  const isPause = (part: number) =>
    part < level - FADED || part <= toDecibels(SILENCE);
  const first = levels.findIndex((part) => !isPause(part));
  const last = levels.findLastIndex((part) => !isPause(part));
  let longest = 0;
  let current = 0;
  for (const part of levels.slice(first, last + 1)) {
    current = isPause(part) ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return {
    atSeam: (first + levels.length - 1 - last) * seconds,
    elsewhere: longest * seconds,
  };
}

/** How much louder the start of a loop is than its end, and the largest such change elsewhere, in dB. */
function measureChanges(sound: SoundSamples) {
  const levels = measureLevels(sound, 0.05);
  const changes = levels
    .slice(1)
    .map((level, index) => Math.abs(level - (levels[index] ?? level)));
  return {
    atSeam: (levels[0] ?? 0) - (levels.at(-1) ?? 0),
    elsewhere: Math.max(0, ...changes),
  };
}

/**
 * What a player would notice when the sound starts again after its end. A rhythm has pauses and
 * sudden changes everywhere, so only what is worse than in the rest of the sound counts.
 */
export function findLoopProblems(sound: SoundSamples): string[] {
  const pauses = measurePauses(sound);
  // The rest says nothing about a sound that has a pause there.
  if (pauses.atSeam > pauses.elsewhere + 0.02)
    return [`a pause of ${pauses.atSeam.toFixed(2)} s`];

  const problems: string[] = [];
  const changes = measureChanges(sound);
  if (Math.abs(changes.atSeam) > changes.elsewhere + 3)
    problems.push(
      `the end is ${Math.abs(changes.atSeam).toFixed(1)} dB ${changes.atSeam > 0 ? "quieter" : "louder"} than the start`,
    );
  if (sound.channels.some((channel) => hasClick(channel, sound.sampleRate)))
    problems.push("a click");
  return problems;
}
