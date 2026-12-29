// Raw sounds for the tests, built from a formula.

export type SoundOptions = {
  seconds?: number;
  sampleRate?: number;
  channels?: number;
  format?: "16 bit" | "24 bit" | "32 bit float";
  /** The value at a time in seconds, from -1 to 1. The same on all channels. */
  wave?: (time: number) => number;
};

const FORMATS = {
  "16 bit": { code: 1, bytes: 2 },
  "24 bit": { code: 1, bytes: 3 },
  "32 bit float": { code: 3, bytes: 4 },
};

export const tone =
  (frequency: number, volume = 0.5) =>
  (time: number) =>
    volume * Math.sin(2 * Math.PI * frequency * time);

/** A WAV file. */
export function createWav({
  seconds = 1,
  sampleRate = 44_100,
  channels = 1,
  format = "16 bit",
  wave = tone(440),
}: SoundOptions = {}): Buffer {
  const { code, bytes } = FORMATS[format];
  const frame = bytes * channels;
  const length = Math.round(seconds * sampleRate);
  const data = Buffer.alloc(length * frame);
  for (let index = 0; index < length * channels; index++) {
    const value = wave(Math.floor(index / channels) / sampleRate);
    const offset = index * bytes;
    if (code === 3) data.writeFloatLE(value, offset);
    else {
      const scale = 2 ** (bytes * 8 - 1) - 1;
      data.writeIntLE(Math.round(value * scale), offset, bytes);
    }
  }

  const header = Buffer.alloc(36);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + 12 + 8 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(code, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * frame, 28);
  header.writeUInt16LE(frame, 32);
  header.writeUInt16LE(bytes * 8, 34);
  // Real files have such parts, too. An odd size is followed by an empty byte.
  const extra = Buffer.from("LIST\x03\0\0\0abc\0", "latin1");
  const dataHeader = Buffer.from("data\0\0\0\0", "latin1");
  dataHeader.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, extra, dataHeader, data]);
}
