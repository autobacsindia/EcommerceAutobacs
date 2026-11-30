/**
 * The shared "voice" of the garage Hilux, so the start-up and the idle loop
 * sound like the same engine. Used by make-engine-idle.mjs and
 * make-engine-start.mjs. Our own synthesis: no third-party audio.
 *
 * Built for PHONE SPEAKERS, which play almost nothing below ~300 Hz: the
 * energy sits in 150 Hz - 4 kHz (exhaust-pulse resonances, a harmonic hum,
 * the diesel clatter), and the ear hears the low engine pitch from those
 * harmonics. Sub-bass is filtered out so it doesn't waste loudness.
 */
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';

export const RATE = 22050;
/** Idle: 800 samples between firings → 27.56 Hz ≈ 827 rpm (4-cyl, 4-stroke). */
export const IDLE_CYCLE = 800;
export const IDLE_RPM = (RATE / IDLE_CYCLE) * 30;

/** Seeded random numbers: the same script always writes the same bytes. */
export function makeRng(seed) {
  let s = seed >>> 0;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  return { rand, noise: () => rand() * 2 - 1 };
}

// Each cylinder fires a little differently: what makes an idle sound like an engine.
const CYL_GAIN = [1.0, 0.84, 0.94, 0.78];
const CYL_KNOCK = [1.0, 0.65, 0.9, 0.55];
const CYL_TONE = [1.0, 1.04, 0.97, 1.02];
// Exhaust-pulse resonances (Hz, decay s, level): the audible "putt" of each firing.
const PULSE = [[95, 0.020, 0.35], [190, 0.024, 1.0], [330, 0.018, 0.8], [540, 0.012, 0.55], [880, 0.007, 0.3]];

/**
 * Add one combustion event at sample `at`.
 * @param add (index, value) => void — wraps for a loop, clips for a one-shot.
 * @param opts.gain loudness of the thump; opts.knock loudness of the diesel clatter.
 */
export function firing(add, at, cyl, rng, { gain = 1, knock = 1 } = {}) {
  const { rand, noise } = rng;
  const g = gain * CYL_GAIN[cyl] * (0.9 + 0.1 * rand());
  const k = knock * CYL_KNOCK[cyl] * (0.75 + 0.5 * rand());
  const len = Math.round(RATE * 0.08);
  const phases = PULSE.map(() => rand() * Math.PI * 2);
  // Clatter: noise through a ~1.6-2.2 kHz two-pole resonator (the diesel "tick").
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
    const y = (1 - rr) * noise() * Math.exp(-t / 0.004) + a1 * y1 + a2 * y2;
    y2 = y1; y1 = y;
    add(at + n, g * pulse * 0.55 + k * y * 9);
  }
}

/** Harmonic hum for one sample, given the firing-rate phase (radians); harmonics 4-24 only. */
export function hum(phase) {
  let h = 0;
  for (let n = 4; n <= 24; n++) h += Math.sin(n * phase + n * 0.9) / n;
  return h;
}

function onePole(x, cutoff, circular) {
  const a = Math.exp(-2 * Math.PI * cutoff / RATE);
  const y = new Float64Array(x.length);
  let s = 0;
  // A loop runs two passes and keeps the second, so the end flows into the start.
  for (let pass = 0; pass < (circular ? 2 : 1); pass++) {
    for (let i = 0; i < x.length; i++) { s = (1 - a) * x[i] + a * s; y[i] = s; }
  }
  return y;
}

/** Low-pass the fizz above ~4 kHz and high-pass out the sub-bass a phone can't play. */
export function shapeForPhone(x, { circular }) {
  const low = onePole(x, 4000, circular);
  const sub = onePole(onePole(low, 110, circular), 110, circular);
  return low.map((v, i) => v - sub[i]);
}

/** Soft clip for density (louder on a small speaker without peaking), normalise to -3 dBFS. */
export function finish(x, drive = 4) {
  const pre = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  const clipped = x.map((v) => Math.tanh((v / pre) * drive));
  const peak = clipped.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  return clipped.map((v) => (v * 0.707) / peak);
}

export function writeWav(file, samples) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  writeFileSync(file, buf);
}
