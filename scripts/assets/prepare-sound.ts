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
import { readWav, type Samples } from "./wav-file.ts";

const USAGE =
  "npm run assets:prepare-sound -- <raw.wav> <prepared.mp3> [--music]";

/** In the best quality that the limit allows. */
async function encodeWithin(megabytes: number, sound: Samples) {
  for (const bitrate of BITRATES) {
    const mp3 = await encodeMp3(sound, bitrate);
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

function describeSound(sound: Samples): string[] {
  const { sampleRate, channels } = sound;
  const silence = measureSilence(sound);
  if (!silence) throw new Error("The sound is silent.");
  const length = (channels[0]?.length ?? 0) / sampleRate;
  const fade = findFadeOut(sound);
  const loopProblems = findLoopProblems(sound);
  return [
    `- Length: ${length.toFixed(2)} s`,
    `- Loudness: ${measureLoudness(sound).toFixed(1)} LUFS, peak ${measurePeak(sound).toFixed(1)} dB`,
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
  const { mp3, bitrate } = await encodeWithin(
    maxMegabytes(values.music ? "music" : "sound"),
    raw,
  );
  // Encoding changes a sound, so the report is about the result.
  const sound = await decodeMp3(mp3);
  const report = describeSound(sound);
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
