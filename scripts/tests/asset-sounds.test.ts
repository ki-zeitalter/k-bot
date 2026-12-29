import { readFileSync } from "node:fs";
import { MPEGDecoder } from "mpg123-decoder";
import { describe, expect } from "vitest";
import { test } from "./asset-project.ts";
import { createWav, tone, type SoundOptions } from "./synthetic-sounds.ts";

/** What a player hears. */
async function playMp3(path: string) {
  const decoder = new MPEGDecoder();
  await decoder.ready;
  const mp3 = readFileSync(path);
  const { channelData, sampleRate, errors } = decoder.decode(mp3);
  decoder.free();
  expect(errors).toEqual([]);
  // The decoder always returns two channels. In the file, 3 means mono.
  const isMono = mp3.readUInt8(3) >> 6 === 3;
  return { channels: channelData.slice(0, isMono ? 1 : 2), sampleRate };
}

/** Unlike a sine, it is loudest where a loop starts again. */
const loudAtSeam = (time: number) => 0.5 * Math.cos(2 * Math.PI * 50 * time);

describe("preparing a sound", { concurrent: true }, () => {
  test.for<[string, SoundOptions, number]>([
    ["mono", {}, 44_100],
    ["stereo", { channels: 2 }, 44_100],
    ["24 bit", { format: "24 bit", sampleRate: 48_000 }, 48_000],
    ["32 bit float", { format: "32 bit float" }, 44_100],
    ["a low sample rate", { sampleRate: 24_000 }, 24_000],
    ["a sample rate that MP3 lacks", { sampleRate: 96_000 }, 48_000],
  ])(
    "turns a WAV file with %s into an MP3 without a gap",
    async ([, options, sampleRate], { project }) => {
      project.write("raw/hum.wav", createWav(options));
      const { status, output } = await project.run(
        "prepare-sound",
        "raw/hum.wav",
        "assets/hum/hum.mp3",
      );
      expect(output).toContain("assets/hum/hum.mp3 written");
      expect(status).toBe(0);

      const sound = await playMp3(project.path("assets/hum/hum.mp3"));
      expect(sound.sampleRate).toBe(sampleRate);
      expect(sound.channels).toHaveLength(options.channels ?? 1);
      for (const samples of sound.channels) {
        // Encoders pad a sound with silence, which a loop would repeat.
        expect(samples).toHaveLength(sampleRate);
        const expected = tone(440);
        const errors = samples.map((value, index) =>
          Math.abs(value - expected(index / sampleRate)),
        );
        // The encoder makes the sound a little quieter.
        expect(Math.max(...errors.slice(500, -500))).toBeLessThan(0.05);
      }
    },
  );

  test("keeps a loop exact where its end meets its start", async ({
    project,
  }) => {
    project.write("raw/hum.wav", createWav({ wave: loudAtSeam }));
    await project.run("prepare-sound", "raw/hum.wav", "hum.mp3");
    const { channels, sampleRate } = await playMp3(project.path("hum.mp3"));
    for (const samples of channels) {
      expect(samples).toHaveLength(sampleRate);
      const errors = samples.map((value, index) =>
        Math.abs(value - loudAtSeam(index / sampleRate)),
      );
      expect(Math.max(...errors)).toBeLessThan(0.05);
    }
  });

  test.for<[string, number, string[], number]>([
    ["lowers the quality of a long sound", 100, [], 80],
    ["allows more for music", 100, ["--music"], 128],
  ])("%s", async ([, seconds, options, bitrate], { project }) => {
    project.write("raw/hum.wav", createWav({ seconds, sampleRate: 16_000 }));
    const { status, output } = await project.run(
      "prepare-sound",
      "raw/hum.wav",
      "hum.mp3",
      ...options,
    );
    expect(status).toBe(0);
    expect(output).toContain(`${bitrate} kbit/s`);
  });

  test("refuses a sound that is too long for the limit", async ({
    project,
  }) => {
    project.write(
      "raw/hum.wav",
      createWav({ seconds: 140, sampleRate: 16_000 }),
    );
    const { status, output } = await project.run(
      "prepare-sound",
      "raw/hum.wav",
      "hum.mp3",
    );
    expect(status).toBe(1);
    expect(output).toContain("more than 1 MB");
    expect(project.has("hum.mp3")).toBe(false);
  });

  test.for<[string, string | Buffer, string, string]>([
    ["is not a WAV file", "ID3", "hum.mp3", "raw/hum.wav is not a WAV file"],
    ["lacks its samples", createWav().subarray(0, 40), "hum.mp3", "damaged"],
    ["is empty", createWav({ seconds: 0 }), "hum.mp3", "no samples"],
    ["is silent", createWav({ wave: () => 0 }), "hum.mp3", "silent"],
    [
      "has more than two channels",
      createWav({ channels: 6 }),
      "hum.mp3",
      "6 channels",
    ],
    ["would not become an MP3", createWav(), "hum.wav", "must end with .mp3"],
  ])(
    "refuses a sound that %s",
    async ([, content, target, message], { project }) => {
      project.write("raw/hum.wav", content);
      const { status, output } = await project.run(
        "prepare-sound",
        "raw/hum.wav",
        target,
      );
      expect(status).toBe(1);
      expect(output).toContain(message);
      expect(output).not.toContain("    at ");
      expect(project.has(target)).toBe(false);
    },
  );
});

/** Lets a sound start and end at these times, with silence around it. */
const between =
  (start: number, end: number, wave: (time: number) => number) =>
  (time: number) => (time >= start && time < end ? wave(time) : 0);

/** The volume of a soft beat, by the time since its start. */
const beat = (time: number) => Math.min(1, time / 0.02) * Math.exp(-8 * time);

/** Gets quieter from 1 s on, until it ends after 3 s. */
const fadingTone = (time: number) =>
  tone(440)(time) * Math.min(1, (3 - time) / 2);

/** After 2 s, it has half the amplitude, which is 6 dB less. */
const toneToHalfVolume = (time: number) => tone(440)(time) * (1 - time / 4);

/** Two soft beats per second. */
const rhythm = (time: number) => tone(80, 0.8)(time) * beat(time % 0.5);

/** Stops after 0.5 s and leaves a faint noise. */
const toneBeforeNoise = (time: number) =>
  between(0, 0.5, tone(440))(time) + tone(3000, 0.005)(time);

describe("the report on a sound", { concurrent: true }, () => {
  /** The lines of the report by their names. */
  const report = test.extend<{
    describeSound: (options: SoundOptions) => Promise<Record<string, string>>;
  }>({
    describeSound: async ({ project }, use) => {
      await use(async (options) => {
        project.write("raw/hum.wav", createWav(options));
        const { status, output } = await project.run(
          "prepare-sound",
          "raw/hum.wav",
          "hum.mp3",
        );
        expect(status).toBe(0);
        return Object.fromEntries(
          [...output.matchAll(/^- (.+?): (.+)$/gm)].map(([, name, value]) => [
            name,
            value,
          ]),
        );
      });
    },
  });

  // The standard for loudness, ITU-R BS.1770, defines that a sine of 997 Hz at full scale has
  // -3.01 LUFS on one channel. Half the amplitude is 6.02 dB less, a second channel 3.01 dB more.
  report.for<[string, SoundOptions, number]>([
    ["a tone", { wave: tone(997) }, -9.03],
    ["a tone at 48 kHz", { wave: tone(997), sampleRate: 48_000 }, -9.03],
    ["a tone on two channels", { wave: tone(997), channels: 2 }, -6.02],
    ["a quiet tone", { wave: tone(997, 0.05) }, -29.03],
    ["a very short tone", { wave: tone(997), seconds: 0.2 }, -9.03],
    [
      "a tone with a long pause, which does not count",
      { wave: between(0, 2, tone(997)), seconds: 6 },
      // Of its blocks of 0.4 s, 17 are full, and 3 reach into the pause by 1/4, 1/2 and 3/4. The
      // mean of these 20 is 0.34 dB lower.
      -9.37,
    ],
  ])(
    "gives the loudness of %s",
    async ([, options, loudness], { describeSound }) => {
      const { Loudness } = await describeSound(options);
      const measured = Number(/^(-?[\d.]+) LUFS/.exec(Loudness ?? "")?.[1]);
      // The encoder makes the sound a little quieter.
      expect(Math.abs(measured - loudness)).toBeLessThan(0.7);
    },
  );

  report(
    "describes a steady tone that fits as a loop",
    async ({ describeSound }) => {
      expect(await describeSound({ seconds: 2 })).toMatchObject({
        Length: "2.00 s",
        Silence: "none",
        "Fade-out": "none",
        Loop: "fits",
      });
    },
  );

  report("finds silence", async ({ describeSound }) => {
    const wave = between(0.25, 1.5, tone(440));
    expect(await describeSound({ seconds: 2, wave })).toMatchObject({
      Silence: "0.25 s at the start, 0.50 s at the end",
      "Fade-out": "none",
      Loop: "does not fit: a pause of 0.75 s",
    });
  });

  report("finds a fade-out", async ({ describeSound }) => {
    const found = await describeSound({ seconds: 3, wave: fadingTone });
    // It starts after 1 s, but is only noticed once the sound is clearly quieter.
    const [, start] =
      /^from ([\d.]+) s to 3\.00 s$/.exec(found["Fade-out"] ?? "") ?? [];
    expect(Number(start)).toBeGreaterThan(1);
    expect(Number(start)).toBeLessThan(2);
    expect(found["Loop"]).toMatch(/^does not fit: a pause of 0\.[12]\d s$/);
  });

  report("compares the levels of end and start", async ({ describeSound }) => {
    expect(
      await describeSound({ seconds: 2, wave: toneToHalfVolume }),
    ).toMatchObject({
      Loop: expect.stringMatching(
        /^does not fit: the end is [56]\.\d dB quieter than the start/,
      ),
    });
  });

  report.for<[string, SoundOptions]>([
    ["low tone", { wave: tone(50) }],
    ["high tone", { wave: tone(5000) }],
    ["quiet tone", { wave: tone(100, 0.02) }],
    ["tone on two channels", { wave: tone(440), channels: 2 }],
    ["short tone", { wave: tone(440), seconds: 0.05 }],
  ])("accepts a %s as a loop", async ([, options], { describeSound }) => {
    expect(await describeSound(options)).toMatchObject({ Loop: "fits" });
  });

  report.for<[string, SoundOptions]>([
    ["jumps", { wave: tone(440.25) }],
    ["turns back", { wave: tone(440.5) }],
    ["jumps in a low tone", { wave: tone(50.25) }],
  ])(
    "finds a click in a loop that %s",
    async ([, options], { describeSound }) => {
      expect(await describeSound(options)).toMatchObject({
        Loop: "does not fit: a click",
      });
    },
  );

  report("measures a sound at the very end", async ({ describeSound }) => {
    const wave = between(0.41, 0.48, tone(997));
    const { Loudness } = await describeSound({ seconds: 0.48, wave });
    expect(Loudness).toMatch(/^-\d+\.\d LUFS/);
  });

  report.for<[string, SoundOptions, string]>([
    [
      "fades in and out",
      {
        seconds: 4,
        wave: (time) => tone(440)(time) * Math.min(1, time, 4 - time),
      },
      "a pause",
    ],
    [
      "has only faint noise at both ends",
      {
        seconds: 2,
        wave: (time) =>
          between(0.5, 1.5, tone(440))(time) + tone(3000, 0.002)(time),
      },
      "a pause of 1.00 s",
    ],
  ])(
    "finds the gap in a loop that %s",
    async ([, options, problem], { describeSound }) => {
      const { Loop } = await describeSound(options);
      expect(Loop).toContain(`does not fit: ${problem}`);
    },
  );

  report("accepts a rhythm as a loop", async ({ describeSound }) => {
    expect(await describeSound({ seconds: 2, wave: rhythm })).toMatchObject({
      Loop: "fits",
    });
  });

  report(
    "does not take faint noise after a sound for a fade-out",
    async ({ describeSound }) => {
      expect(
        await describeSound({ seconds: 3, wave: toneBeforeNoise }),
      ).toMatchObject({
        "Fade-out": "none",
      });
    },
  );
});
