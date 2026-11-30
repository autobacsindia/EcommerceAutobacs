/**
 * Synthesise a seamless diesel-pickup idle loop (4-cylinder, ~830 rpm) as a WAV.
 * Our own generated audio: no third-party recording, no licence to track.
 *
 *   node scripts/make-engine-idle.mjs assets/sounds/engine-idle.wav
 *
 * Kept as WAV on purpose (~90 KB): AAC/MP3 add encoder padding at the ends,
 * which turns a seamless loop into one that clicks every two seconds.
 * Deterministic: the same script always writes the same bytes.
 *
 * Seamless: the loop is a whole number of firing cycles, every per-event
 * random value comes from a fixed seed, and the filters run circularly
 * (two passes, keeping the second) so the last sample flows into the first.
 */
import { writeFileSync } from 'node:fs';

const RATE = 22050;
const CYCLE = 800;            // samples between firings → 27.56 Hz ≈ 827 rpm (4-cyl, 4-stroke)
const CYCLES = 56;            // multiple of 4 so the cylinder pattern repeats cleanly
const N = CYCLE * CYCLES;     // 44 800 samples ≈ 2.03 s

let seed = 20261130;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const noise = () => rand() * 2 - 1;

// Each cylinder fires a little differently: what makes an idle sound like an engine.
const CYL_GAIN = [1.0, 0.86, 0.95, 0.8];
const CYL_KNOCK = [1.0, 0.7, 0.9, 0.6];

const out = new Float64Array(N);
const add = (i, v) => { out[((i % N) + N) % N] += v; };

for (let c = 0; c < CYCLES; c++) {
  const start = c * CYCLE + Math.round(noise() * 6);     // slight timing jitter
  const g = CYL_GAIN[c % 4] * (0.92 + 0.08 * rand());
  const k = CYL_KNOCK[c % 4] * (0.8 + 0.4 * rand());
  const len = Math.round(RATE * 0.09);
  for (let n = 0; n < len; n++) {
    const t = n / RATE;
    // Combustion thump: low decaying tones.
    const thump = Math.exp(-t / 0.018) * Math.sin(2 * Math.PI * 48 * t)
      + 0.6 * Math.exp(-t / 0.011) * Math.sin(2 * Math.PI * 96 * t + 0.7)
      + 0.25 * Math.exp(-t / 0.006) * Math.sin(2 * Math.PI * 210 * t);
    // Diesel clatter: a very short noisy tick at ignition.
    const tick = Math.exp(-t / 0.0025) * noise();
    add(start + n, g * thump * 0.9 + k * tick * 0.35);
  }
}

// Continuous body rumble at the firing frequency and its 2nd harmonic, plus breathy noise.
const f0 = RATE / CYCLE;
for (let i = 0; i < N; i++) {
  const t = i / RATE;
  out[i] += 0.12 * Math.sin(2 * Math.PI * f0 * t) + 0.08 * Math.sin(2 * Math.PI * 2 * f0 * t + 1.1);
  out[i] += 0.05 * noise();
}

// Circular one-pole filters: low-pass to round the clatter, high-pass to drop DC.
function circularLowpass(x, cutoff) {
  const a = Math.exp(-2 * Math.PI * cutoff / RATE);
  const y = new Float64Array(x.length);
  let s = 0;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < x.length; i++) { s = (1 - a) * x[i] + a * s; y[i] = s; }
  return y;
}
const low = circularLowpass(out, 1800);
const drift = circularLowpass(low, 18);
const shaped = low.map((v, i) => v - drift[i]);

// Soft clip and normalise to -3 dBFS.
const clipped = shaped.map((v) => Math.tanh(v * 1.4));
const peak = clipped.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const gain = 0.707 / peak;

const buf = Buffer.alloc(44 + N * 2);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 2, 4); buf.write('WAVE', 8);
buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
buf.write('data', 36); buf.writeUInt32LE(N * 2, 40);
for (let i = 0; i < N; i++) buf.writeInt16LE(Math.round(clipped[i] * gain * 32767), 44 + i * 2);

const file = process.argv[2] || 'engine-idle.wav';
writeFileSync(file, buf);
console.log(`${file}: ${(N / RATE).toFixed(3)} s, ${RATE} Hz mono, ${CYCLES} firings at ${(f0 * 30).toFixed(0)} rpm`);
