import { MPEGDecoder } from "mpg123-decoder";
import { createMp3Encoder } from "wasm-media-encoders";
import type { Samples } from "./wav-file.ts";

/** Even lower ones exist, but nobody wants to hear them. */
const SAMPLE_RATES = [16_000, 22_050, 24_000, 32_000, 44_100, 48_000] as const;

/** In kbit/s, the best one first. Each sample rate above supports them all. */
export const BITRATES = [128, 112, 96, 80, 64] as const;
type Bitrate = (typeof BITRATES)[number];

/** Samples of silence that LAME puts before each sound. */
const ENCODER_DELAY = 576;

/** Reads what this file needs of the header that starts each frame. */
function readFrameHeader(mp3: Buffer, offset: number, sampleRate: number) {
  if (mp3.readUInt16BE(offset) < 0xffe0)
    throw new Error("The encoder delivered a damaged MP3.");
  const isMpeg1 = ((mp3.readUInt8(offset + 1) >> 3) & 3) === 3;
  const isMono = mp3.readUInt8(offset + 3) >> 6 === 3;
  const isPadded = ((mp3.readUInt8(offset + 2) >> 1) & 1) === 1;
  return {
    isMono,
    isPadded,
    samples: isMpeg1 ? 1152 : 576,
    /** Bytes between the header and the sound. */
    sideInfo: isMpeg1 ? (isMono ? 17 : 32) : isMono ? 9 : 17,
    size: (bitrate: Bitrate) =>
      Math.floor(((isMpeg1 ? 144 : 72) * bitrate * 1000) / sampleRate),
  };
}

/**
 * MP3 consists of frames of a fixed length, so a sound gets silence before its start and after its
 * end, which would be a gap in every loop. This adds the frame, called "Info" or "LAME tag", that
 * tells players how much to cut off. The encoder leaves it out.
 */
function addInfoFrame(
  mp3: Buffer,
  length: number,
  sampleRate: number,
  bitrate: Bitrate,
): Buffer {
  const first = readFrameHeader(mp3, 0, sampleRate);
  const size = first.size(bitrate);
  let frames = 0;
  for (let offset = 0; offset < mp3.length; frames++)
    offset +=
      size + (readFrameHeader(mp3, offset, sampleRate).isPadded ? 1 : 0);

  const info = Buffer.alloc(size);
  mp3.copy(info, 0, 0, 4);
  // This frame has no padding byte of its own.
  info.writeUInt8(info.readUInt8(2) & ~0b10, 2);
  const tag = info.subarray(4 + first.sideInfo);
  tag.write("Info", 0);
  // The number of frames and of bytes follow.
  tag.writeUInt32BE(0b11, 4);
  tag.writeUInt32BE(frames, 8);
  tag.writeUInt32BE(size + mp3.length, 12);
  // Players look for this name before they read the two lengths, of 12 bits each.
  tag.write("LAME3.100", 16);
  const padding = frames * first.samples - ENCODER_DELAY - length;
  tag.writeUIntBE(ENCODER_DELAY * 2 ** 12 + padding, 37, 3);
  return Buffer.concat([info, mp3]);
}

export async function encodeMp3(
  { sampleRate, channels }: Samples,
  bitrate: Bitrate,
): Promise<Buffer> {
  const [first] = channels;
  if (!first) throw new Error("A sound needs a channel.");
  const outputSampleRate =
    SAMPLE_RATES.find((rate) => rate >= sampleRate) ?? 48_000;
  const encoder = await createMp3Encoder();
  encoder.configure({
    sampleRate,
    channels: channels.length === 1 ? 1 : 2,
    bitrate,
    outputSampleRate,
  });
  // The encoder reuses its memory, so each result has to be copied.
  const mp3 = Buffer.concat([
    Buffer.from(encoder.encode(channels)),
    Buffer.from(encoder.finalize()),
  ]);
  const length = Math.round((first.length * outputSampleRate) / sampleRate);
  return addInfoFrame(mp3, length, outputSampleRate, bitrate);
}

/** The sound as a player hears it, from an MP3 that `encodeMp3` made. */
export async function decodeMp3(mp3: Buffer): Promise<Samples> {
  const decoder = new MPEGDecoder();
  await decoder.ready;
  const { channelData, sampleRate, errors } = decoder.decode(mp3);
  decoder.free();
  const [error] = errors;
  if (error) throw new Error(`The MP3 is damaged: ${error.message}`);
  // The decoder returns two channels in any case.
  const { isMono } = readFrameHeader(mp3, 0, sampleRate);
  return { sampleRate, channels: channelData.slice(0, isMono ? 1 : 2) };
}
