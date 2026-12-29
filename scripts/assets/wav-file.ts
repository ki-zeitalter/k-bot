import { readFileSync } from "node:fs";
import type { SoundSamples } from "./sound-samples.ts";

/** Reads the number at an offset, from -1 to 1. */
type NumberReader = (data: Buffer, offset: number) => number;

const readInteger =
  (bits: number): NumberReader =>
  (data, offset) =>
    data.readIntLE(offset, bits / 8) / 2 ** (bits - 1);

/** By the format's code in the file and its bits: 1 means PCM, 3 means floating point. */
const READERS: Partial<Record<string, NumberReader>> = {
  // Only 8 bits have no sign.
  "1/8": (data, offset) => (data.readUInt8(offset) - 128) / 128,
  "1/16": readInteger(16),
  "1/24": readInteger(24),
  "1/32": readInteger(32),
  "3/32": (data, offset) => data.readFloatLE(offset),
  "3/64": (data, offset) => data.readDoubleLE(offset),
};

/** This code says that the real one comes later in the header. */
const EXTENSIBLE = 0xfffe;

/** The parts of the file by name, the first one of each. */
function readChunks(path: string): Map<string, Buffer> {
  const file = readFileSync(path);
  if (
    file.toString("latin1", 0, 4) !== "RIFF" ||
    file.toString("latin1", 8, 12) !== "WAVE"
  )
    throw new Error(`${path} is not a WAV file`);
  const chunks = new Map<string, Buffer>();
  let offset = 12;
  while (offset + 8 <= file.length) {
    const name = file.toString("latin1", offset, offset + 4);
    const size = file.readUInt32LE(offset + 4);
    // Programs that write into a pipe do not know the size, so the last part may claim too much.
    const content = file.subarray(offset + 8, offset + 8 + size);
    if (!chunks.has(name)) chunks.set(name, content);
    offset += 8 + size + (size % 2);
  }
  return chunks;
}

function parseFormat(path: string, format: Buffer) {
  const count = format.readUInt16LE(2);
  const sampleRate = format.readUInt32LE(4);
  const bits = format.readUInt16LE(14);
  const isExtensible =
    format.readUInt16LE(0) === EXTENSIBLE && format.length >= 26;
  const code = format.readUInt16LE(isExtensible ? 24 : 0);
  const read = READERS[`${code}/${bits}`];
  if (!read)
    throw new Error(
      `${path} has an unsupported format (code ${code}, ${bits} bits), save it as PCM with 16 or 24 bits`,
    );
  if (count !== 1 && count !== 2)
    throw new Error(`${path} has ${count} channels, only 1 or 2 are supported`);
  if (sampleRate === 0) throw new Error(`${path} has a sample rate of 0`);
  return { count, sampleRate, bytes: bits / 8, read };
}

export function readWav(path: string): SoundSamples {
  const chunks = readChunks(path);
  const format = chunks.get("fmt ");
  const data = chunks.get("data");
  if (!format || format.length < 16 || !data)
    throw new Error(`${path} is damaged: it lacks its format or its samples`);
  const { count, sampleRate, bytes, read } = parseFormat(path, format);
  const length = Math.floor(data.length / (bytes * count));
  if (length === 0) throw new Error(`${path} contains no samples`);
  return {
    sampleRate,
    channels: Array.from({ length: count }, (_channel, channel) =>
      Float32Array.from({ length }, (_sample, index) =>
        read(data, (index * count + channel) * bytes),
      ),
    ),
  };
}
