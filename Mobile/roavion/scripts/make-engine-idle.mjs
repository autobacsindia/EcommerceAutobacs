/**
 * Synthesise a seamless diesel-pickup idle loop (4-cylinder, ~830 rpm) as a WAV.
 * Our own generated audio: no third-party recording, no licence to track.
 *
 *   node scripts/make-engine-idle.mjs assets/sounds/engine-idle.wav
 *
 * Built for PHONE SPEAKERS. A phone speaker plays almost nothing below
 * ~300 Hz, so a real idle's deep thump (25-100 Hz) is silent on it. The ear
 * still hears an engine from the harmonics above that (the "missing
 * fundamental"), so the energy here sits in 150 Hz - 4 kHz: exhaust-pulse
 * resonances, a harmonic hum at the firing rate, and the diesel clatter that
 * makes a Hilux sound like a diesel. Sub-bass is filtered out so it doesn't
 * waste loudness the speaker can't use.
 *
 * Kept as WAV on purpose (~90 KB): AAC/MP3 add encoder padding at the ends,
 * which turns a seamless loop into one that clicks every two seconds.
 * Deterministic: the same script always writes the same bytes.
 *
 * Seamless: the loop is a whole number of firing cycles, every per-event
 * random value comes from a fixed seed, and the filters run circularly
 * (two passes, keeping the second) so the last sample flows into the first.
 */
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';

const RATE = 22050;
const CYCLE = 800;            // samples between firings → 27.56 Hz ≈ 827 rpm (4-cyl, 4-stroke)
const CYCLES = 56;            // multiple of 4 so the cylinder pattern repeats cleanly
const N = CYCLE * CYCLES;     // 44 800 samples ≈ 2.03 s

let seed = 20261130;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const noise = () => rand() * 2 - 1;

// Each cylinder fires a little differently: what makes an idle sound like an engine.
const CYL_GAIN = [1.0, 0.84, 0.94, 0.78];
const CYL_KNOCK = [1.0, 0.65, 0.9, 0.55];
const CYL_TONE = [1.0, 1.04, 0.97, 1.02]; // slight pitch difference per cylinder

const out = new Float64Array(N);
const add = (i, v) => { out[((i % N) + N) % N] += v; };

// Exhaust-pulse resonances (Hz, decay s, level): the audible "putt" of each firing.
const PULSE = [[95, 0.020, 0.35], [190, 0.024, 1.0], [330, 0.018, 0.8], [540, 0.012, 0.55], [880, 0.007, 0.3]];

for (let c = 0; c < CYCLES; c++) {
  const cyl = c % 4;
  const start = c * CYCLE + Math.round(noise() * 6);     // slight timing jitter
  const g = CYL_GAIN[cyl] * (0.9 + 0.1 * rand());
  const k = CYL_KNOCK[cyl] * (0.75 + 0.5 * rand());
  const len = Math.round(RATE * 0.08);
  const phases = PULSE.map(() => rand() * Math.PI * 2);
  // Clatter: noise through a ~1.4-2.6 kHz two-pole resonator (the diesel "tick").
  const fc = 1900 * (0.85 + 0.3 * rand());
  const rr = 0.93;
  const a1 = 2 * rr * Math.cos(2 * Math.PI * fc / RATE);
  const a2 = -rr * rr;
  let y1 = 0, y2 = 0;
  for (let n = 0; n < len; n++) {
    const t = n / RATE;
    let pulse = 0;
    PULSE.forEach(([f, d, lvl], j) => {
      pulse += lvl * Math.exp(-t / d) * Math.sin(2 * Math.PI * f * CYL_TONE[cyl] * t + phases[j]);
    });
    const env = Math.exp(-t / 0.004);
    const y = (1 - rr) * noise() * env + a1 * y1 + a2 * y2;
    y2 = y1; y1 = y;
    add(start + n, g * pulse * 0.55 + k * y * 9);
  }
}

// Harmonic hum at the firing rate: the ear hears the 27.5 Hz pitch from these.
const f0 = RATE / CYCLE;
for (let i = 0; i < N; i++) {
  const t = i / RATE;
  let hum = 0;
  for (let h = 4; h <= 24; h++) hum += Math.sin(2 * Math.PI * h * f0 * t + h * 0.9) / h;
  out[i] += 0.18 * hum + 0.03 * noise();
}

// Circular one-pole filters: low-pass the fizz above ~4 kHz, high-pass out the
// sub-bass a phone can't play (and any DC).
function circularLowpass(x, cutoff) {
  const a = Math.exp(-2 * Math.PI * cutoff / RATE);
  const y = new Float64Array(x.length);
  let s = 0;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < x.length; i++) { s = (1 - a) * x[i] + a * s; y[i] = s; }
  return y;
}
const low = circularLowpass(out, 4000);
const sub = circularLowpass(circularLowpass(low, 110), 110);
const shaped = low.map((v, i) => v - sub[i]);

// Soft clip for density (louder on a small speaker without peaking), normalise to -3 dBFS.
const pre = shaped.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const clipped = shaped.map((v) => Math.tanh((v / pre) * 4));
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
