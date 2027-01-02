// Generates the handmade click and siren sounds in `assets/` at no cost and prepares them as MP3s.
//
//   node scripts/handmade-sounds.ts
//
// Writes raw WAVs to `assets-raw/` (ignored by Git) and encodes the prepared MP3s via
// `scripts/assets/prepare-sound.ts`.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const SAMPLE_RATE = 44_100;
const TWO_PI = 2 * Math.PI;

/** Encodes mono 16-bit PCM samples in [-1, 1] as a standard RIFF/WAVE buffer. */
function encodeMonoWav(samples: Float64Array, sampleRate: number): Buffer {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * bytesPerSample, 28);
  buffer.writeUInt16LE(bytesPerSample, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  const scale = 32_767;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    buffer.writeInt16LE(Math.round(clamped * scale), 44 + i * bytesPerSample);
  }
  return buffer;
}

/** Normalizes peak amplitude to `targetPeak` (in linear amplitude, e.g. 0.7 ≈ -3.1 dB). */
function normalizePeak(
  samples: Float64Array,
  targetPeak: number,
): Float64Array {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    peak = Math.max(peak, Math.abs(samples[i] ?? 0));
  }
  if (peak === 0) return samples;
  const gain = targetPeak / peak;
  for (let i = 0; i < samples.length; i++) {
    samples[i] = (samples[i] ?? 0) * gain;
  }
  return samples;
}

/** Short mechanical switch click (~0.09 s), starting immediately at sample 0 with no leading silence. */
function synthesizeClick(): Float64Array {
  const duration = 0.09;
  const length = Math.round(duration * SAMPLE_RATE);
  const samples = new Float64Array(length);
  const tailStart = duration - 0.008;

  for (let i = 0; i < length; i++) {
    const t = i / SAMPLE_RATE;
    // Immediate sharp mechanical contact transient at t = 0.
    const snap =
      0.55 * Math.cos(TWO_PI * 2450 * t) * Math.exp(-t / 0.0024) +
      0.35 * Math.cos(TWO_PI * 4300 * t) * Math.exp(-t / 0.0016);
    // Damped metal housing body resonance.
    const body =
      0.38 * Math.sin(TWO_PI * 880 * t + 0.35) * Math.exp(-t / 0.011) +
      0.24 * Math.sin(TWO_PI * 340 * t + 0.2) * Math.exp(-t / 0.017);
    // Crisp secondary switch latch settle at 22 ms.
    const dt = t - 0.022;
    const latch =
      dt >= 0
        ? 0.24 * Math.cos(TWO_PI * 1900 * dt) * Math.exp(-dt / 0.0042)
        : 0;

    let value = snap + body + latch;
    if (t > tailStart) {
      const fade = (duration - t) / (duration - tailStart);
      value *= Math.max(0, fade);
    }
    samples[i] = value;
  }
  return normalizePeak(samples, 0.72);
}

/**
 * Seamless 2.0 s industrial warning siren loop.
 * Exact integer cycle count (`fCenter * period = 1320`) guarantees identical phase, level and slope
 * at both ends so the loop seam has no click, pause or jump.
 */
function synthesizeSiren(): Float64Array {
  const period = 2.0;
  const length = Math.round(period * SAMPLE_RATE);
  const samples = new Float64Array(length);
  const fCenter = 660;
  const fDev = 170;

  for (let i = 0; i < length; i++) {
    const t = i / SAMPLE_RATE;
    const cycleAngle = (TWO_PI * t) / period;
    const phase =
      TWO_PI *
      (fCenter * t - ((fDev * period) / TWO_PI) * Math.sin(cycleAngle));
    const tone =
      0.56 * Math.sin(phase) +
      0.24 * Math.sin(2 * phase) +
      0.11 * Math.sin(3 * phase) +
      0.05 * Math.sin(4 * phase);
    const swell = 0.88 - 0.12 * Math.cos(cycleAngle);
    samples[i] = tone * swell;
  }
  return normalizePeak(samples, 0.38);
}

function writeAndPrepare(name: string, samples: Float64Array): void {
  const rawPath = `assets-raw/${name}/${name}.wav`;
  const preparedPath = `assets/${name}/${name}.mp3`;
  mkdirSync(dirname(rawPath), { recursive: true });
  writeFileSync(rawPath, encodeMonoWav(samples, SAMPLE_RATE));
  execFileSync(
    process.execPath,
    ["scripts/assets/prepare-sound.ts", rawPath, preparedPath],
    { stdio: "inherit" },
  );
}

writeAndPrepare("click", synthesizeClick());
writeAndPrepare("siren", synthesizeSiren());
