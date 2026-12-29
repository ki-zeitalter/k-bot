import { readFileSync } from "node:fs";

/** Samples from -1 to 1, one array per channel. */
export type Samples = { sampleRate: number; channels: Float32Array[] };

/** The codes that a WAV file uses for its format. */
const PCM = 1;
const FLOAT = 3;
/** The real code comes later in the header. */
const EXTENSIBLE = 0xfffe;

/** The parts of the file by name, the first one of each. */
function readChunks(file: Buffer): Map<string, Buffer> {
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

/** How to read one sample at an offset. */
function chooseReader(
  code: number,
  bits: number,
): ((data: Buffer, offset: number) => number) | undefined {
  if (code === FLOAT && bits === 32)
    return (data, offset) => data.readFloatLE(offset);
  if (code === FLOAT && bits === 64)
    return (data, offset) => data.readDoubleLE(offset);
  // Only 8 bits have no sign.
  if (code === PCM && bits === 8)
    return (data, offset) => (data.readUInt8(offset) - 128) / 128;
  if (code === PCM && [16, 24, 32].includes(bits))
    return (data, offset) => data.readIntLE(offset, bits / 8) / 2 ** (bits - 1);
  return undefined;
}

export function readWav(path: string): Samples {
  const file = readFileSync(path);
  if (
    file.toString("latin1", 0, 4) !== "RIFF" ||
    file.toString("latin1", 8, 12) !== "WAVE"
  )
    throw new Error(`${path} is not a WAV file`);
  const chunks = readChunks(file);
  const format = chunks.get("fmt ");
  const data = chunks.get("data");
  if (!format || format.length < 16 || !data)
    throw new Error(`${path} is damaged: it lacks its format or its samples`);

  const count = format.readUInt16LE(2);
  const sampleRate = format.readUInt32LE(4);
  const bits = format.readUInt16LE(14);
  const shortCode = format.readUInt16LE(0);
  const code =
    shortCode === EXTENSIBLE && format.length >= 26
      ? format.readUInt16LE(24)
      : shortCode;
  const read = chooseReader(code, bits);
  if (!read)
    throw new Error(
      `${path} has an unsupported format (code ${code}, ${bits} bits), save it as PCM with 16 or 24 bits`,
    );
  if (count !== 1 && count !== 2)
    throw new Error(`${path} has ${count} channels, only 1 or 2 are supported`);
  if (sampleRate === 0) throw new Error(`${path} has a sample rate of 0`);

  const bytes = bits / 8;
  const length = Math.floor(data.length / (bytes * count));
  return {
    sampleRate,
    channels: Array.from({ length: count }, (_channel, channel) =>
      Float32Array.from({ length }, (_sample, index) =>
        read(data, (index * count + channel) * bytes),
      ),
    ),
  };
}
