// Turns a raw sound, whether generated, handmade or third-party, into an MP3 for the game, and
// reports what can be measured about it:
//
//   node scripts/assets/prepare-sound.ts <raw.wav> <prepared.mp3> [--music]
//
// docs/assets.md explains the report.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { parseFiles, refuseToOverwrite, runCommand } from "./command.ts";
import { maxMegabytes, MB } from "./file-size.ts";
import { BITRATES, decodeMp3, encodeMp3 } from "./mp3-file.ts";
import {
  findFadeOut,
  findLoopProblems,
  measureLoudness,
  measurePeak,
  measureSilence,
} from "./sound-measures.ts";
import { lengthOf, type SoundSamples } from "./sound-samples.ts";
import { readWav } from "./wav-file.ts";

const USAGE =
  "npm run assets:prepare-sound -- <raw.wav> <prepared.mp3> [--music]";

/** In the best quality that the limit allows. */
async function encodeWithin(
  megabytes: number,
  sound: SoundSamples,
  isLoop: boolean,
) {
  for (const bitrate of BITRATES) {
    const mp3 = await encodeMp3(sound, { bitrate, isLoop });
    if (mp3.length <= megabytes * MB) return { mp3, bitrate };
  }
  throw new Error(
    `The sound is too long: even at ${BITRATES.at(-1)} kbit/s, it has more than ${megabytes} MB.`,
  );
}

function describeSilence({ start, end }: { start: number; end: number }) {
  const places = [
    { seconds: start, place: "start" },
    { seconds: end, place: "end" },
  ]
    .map(({ seconds, place }) => ({ seconds: seconds.toFixed(2), place }))
    .filter(({ seconds }) => seconds !== "0.00");
  return (
    places
      .map(({ seconds, place }) => `${seconds} s at the ${place}`)
      .join(", ") || "none"
  );
}

function describeSound(sound: SoundSamples, loopProblems: string[]): string[] {
  const silence = measureSilence(sound);
  if (!silence) throw new Error("The sound is silent.");
  const loudness = measureLoudness(sound);
  const fade = findFadeOut(sound);
  return [
    `- Length: ${(lengthOf(sound) / sound.sampleRate).toFixed(2)} s`,
    `- Loudness: ${loudness?.toFixed(1) ?? "below -70"} LUFS, peak ${measurePeak(sound).toFixed(1)} dB`,
    `- Silence: ${describeSilence(silence)}`,
    `- Fade-out: ${fade ? `from ${fade.start.toFixed(2)} s to ${fade.end.toFixed(2)} s` : "none"}`,
    `- Loop: ${loopProblems.length > 0 ? `does not fit: ${loopProblems.join(", ")}` : "fits"}`,
  ];
}

await runCommand(USAGE, async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { music: { type: "boolean" } },
  });
  const { input, output } = parseFiles(positionals, ".mp3");
  refuseToOverwrite(output, [input]);

  const raw = readWav(input);
  if (!measureSilence(raw)) throw new Error(`${input} is silent`);
  // Encoding blurs the seam of a loop that does not fit, so only the raw sound shows it clearly.
  const loopProblems = findLoopProblems(raw);
  const { mp3, bitrate } = await encodeWithin(
    maxMegabytes(values.music ? "music" : "sound"),
    raw,
    loopProblems.length === 0,
  );
  // Encoding changes a sound, so the rest of the report is about the result.
  const sound = await decodeMp3(mp3);
  const report = describeSound(sound, loopProblems);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, mp3);
  console.log(
    [
      `${output} written:`,
      ...report,
      `- Format: ${sound.channels.length === 1 ? "mono" : "stereo"}, ${sound.sampleRate} Hz, ${bitrate} kbit/s`,
      `- File size: ${Math.ceil(mp3.length / 1024)} KB`,
    ].join("\n"),
  );
});
