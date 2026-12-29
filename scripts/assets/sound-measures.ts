// What can be measured about a sound, for agents, who cannot hear it.
import type { Samples } from "./wav-file.ts";

const toDecibels = (amplitude: number) => 20 * Math.log10(amplitude);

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

export function measurePeak({ channels }: Samples): number {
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

const toLoudness = (power: number) => -0.691 + 10 * Math.log10(power);

/** The integrated loudness of ITU-R BS.1770 in LUFS. Pauses do not count. */
export function measureLoudness({ sampleRate, channels }: Samples): number {
  const filters = createLoudnessFilters(sampleRate);
  const heard = channels.map((channel) => filters.reduce(applyFilter, channel));
  const length = heard[0]?.length ?? 0;
  // The standard measures blocks of 0.4 s. A shorter sound is one block.
  const block = Math.min(length, Math.round(0.4 * sampleRate));
  const step = Math.round(0.1 * sampleRate);
  const powers: number[] = [];
  for (let start = 0; start + block <= length; start += step)
    powers.push(
      // The standard adds up the channels.
      measurePower(heard, start, start + block) * channels.length,
    );
  const audible = powers.filter((power) => toLoudness(power) > -70);
  const gate = toLoudness(mean(audible)) - 10;
  return toLoudness(mean(audible.filter((power) => toLoudness(power) > gate)));
}

const isAudible = (value: number) => Math.abs(value) > SILENCE;

/** The first and the last sample that are not silent. Missing if all are. */
function findAudible({ channels }: Samples) {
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
export function measureSilence(sound: Samples) {
  const audible = findAudible(sound);
  if (!audible) return undefined;
  const length = sound.channels[0]?.length ?? 0;
  return {
    start: audible.first / sound.sampleRate,
    end: (length - 1 - audible.last) / sound.sampleRate,
  };
}

/** A fade-out ends at least this much below the level of the whole sound, in dB. */
const FADED = 20;

/** Where the sound becomes quieter for the last time, if it ends quietly, in seconds. */
export function findFadeOut(sound: Samples) {
  const { sampleRate, channels } = sound;
  const audible = findAudible(sound);
  if (!audible) return undefined;
  const end = audible.last + 1;
  const measure = (from: number, to: number) =>
    10 * Math.log10(measurePower(channels, from, to));
  const level = measure(audible.first, end);
  // Long enough for a whole period of a low hum.
  const step = Math.round(0.02 * sampleRate);
  if (measure(end - step, end) > level - FADED) return undefined;
  let start = end - step;
  while (start > audible.first && measure(start - step, start) < level - 3)
    start -= step;
  // Every sound that stops at once takes a moment.
  if (end - start < 0.1 * sampleRate) return undefined;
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

/** Shorter pauses are only a wave that starts at 0. */
const SHORT_PAUSE = 0.01;

/** Largest difference in level, in dB, that a loop may have between its end and its start. */
const MAX_STEP = 3;

/** What a player would notice when the sound starts again after its end. */
export function findLoopProblems(sound: Samples): string[] {
  const { sampleRate, channels } = sound;
  const silence = measureSilence(sound);
  const pause = silence ? silence.start + silence.end : 0;
  // The rest says nothing about a sound that has a pause there.
  if (pause > SHORT_PAUSE) return [`a pause of ${pause.toFixed(2)} s`];

  const problems: string[] = [];
  const length = channels[0]?.length ?? 0;
  const part = Math.min(Math.round(0.25 * sampleRate), length);
  const step =
    10 *
    Math.log10(
      measurePower(channels, length - part, length) /
        measurePower(channels, 0, part),
    );
  if (Math.abs(step) > MAX_STEP)
    problems.push(
      `the end is ${Math.abs(step).toFixed(1)} dB ${step < 0 ? "quieter" : "louder"} than the start`,
    );
  if (channels.some((channel) => hasClick(channel, sampleRate)))
    problems.push("a click");
  return problems;
}
