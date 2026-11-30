/**
 * Cut the garage engine sounds from our own Hilux recording.
 *
 * Source: scripts/audio-src/hilux-start-idle.mp3 (recorded for Autobacs and
 * supplied by the owner on 2026-11-30; 16.4 s: starter crank, catch, a short
 * idle, then throttle blips). Only the start-up and the idle are used.
 *
 * macOS (afconvert ships with it) decodes the MP3; this script does the rest:
 *
 *   afconvert -f WAVE -d LEI16@22050 -c 1 scripts/audio-src/hilux-start-idle.mp3 /tmp/hilux.wav
 *   node scripts/cut-engine-recording.mjs /tmp/hilux.wav assets/sounds
 *
 * Writes:
 *   engine-start.wav  crank + catch + settle, fading out at the end
 *   engine-idle.wav   a seamless idle loop (crossfaded join, no click)
 *
 * The app brings the idle in at START_IDLE_HANDOFF_MS (src/garage/useEngineSound.ts),
 * which must equal FADE_FROM below: the start-up fades out under the idle there.
 *
 * Kept as WAV on purpose: AAC/MP3 add encoder padding at the ends, which
 * turns a seamless loop into one that clicks on every repeat.
 */
import { Buffer } from 'node:buffer';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Where things are in the recording (seconds), found by measuring its loudness
// and engine speed: the starter whines 0-1.0 s, the engine catches ~1.0 s and
// idles evenly (~1,100 rpm) 1.2-2.9 s; the blips start at 3.0 s.
const START_END = 2.2;     // the start-up clip runs to here...
const FADE_FROM = 1.9;     // ...fading out from here (= START_IDLE_HANDOFF_MS)
const IDLE_FROM = 1.2;     // the steady idle used for the loop
const IDLE_TO = 2.9;
const JOIN = 0.2;          // crossfade length at the loop's join (s)

const HIGH_PASS_HZ = 80;   // rumble a phone speaker can't play; it only eats loudness
const IDLE_RMS_DBFS = -14; // both clips get the same gain, set so the idle sits here
const LIMIT = 0.8;         // soft-limit peaks above this (the starter's first kick)

function readWav(file) {
  const b = readFileSync(file);
  let p = 12, rate = 0, channels = 0, bits = 0;
  while (p < b.length) {
    const id = b.toString('ascii', p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') { channels = b.readUInt16LE(p + 10); rate = b.readUInt32LE(p + 12); bits = b.readUInt16LE(p + 22); }
    if (id === 'data') {
      if (channels !== 1 || bits !== 16) throw new Error(`${file}: need 16-bit mono (got ${channels} ch, ${bits} bit) — decode with afconvert as above`);
      const n = size / 2;
      const x = new Float64Array(n);
      for (let i = 0; i < n; i++) x[i] = b.readInt16LE(p + 8 + i * 2) / 32768;
      return { rate, x };
    }
    p += 8 + size + (size & 1);
  }
  throw new Error(`${file}: no audio data`);
}

function writeWav(file, rate, x) {
  const n = x.length;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  writeFileSync(file, b);
}

/** Two cascaded one-pole high-passes (12 dB/octave). */
function highPass(x, rate, hz) {
  const a = Math.exp(-2 * Math.PI * hz / rate);
  let y = x;
  for (let k = 0; k < 2; k++) {
    const out = new Float64Array(y.length);
    let low = 0;
    for (let i = 0; i < y.length; i++) { low = (1 - a) * y[i] + a * low; out[i] = y[i] - low; }
    y = out;
  }
  return y;
}

const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const softLimit = (v) => {
  const m = Math.abs(v);
  return m <= LIMIT ? v : Math.sign(v) * (LIMIT + (1 - LIMIT) * Math.tanh((m - LIMIT) / (1 - LIMIT)));
};

/**
 * A seamless loop from `seg`: its last JOIN seconds are crossfaded into its
 * start, so the final sample flows into the first. The loop length is picked
 * where the two blended stretches match best, so the join doesn't smear.
 */
function makeLoop(seg, rate) {
  const F = Math.round(JOIN * rate);
  const maxL = seg.length - F;
  const minL = maxL - Math.round(0.3 * rate);
  let bestL = maxL, best = -Infinity;
  for (let L = minL; L <= maxL; L++) {
    let c = 0, ea = 0, eb = 0;
    for (let i = 0; i < F; i += 2) { c += seg[i] * seg[L + i]; ea += seg[i] ** 2; eb += seg[L + i] ** 2; }
    const score = c / Math.sqrt(ea * eb || 1);
    if (score > best) { best = score; bestL = L; }
  }
  const loop = Float64Array.from(seg.subarray(0, bestL));
  for (let i = 0; i < F; i++) {
    const u = (i / F) * (Math.PI / 2);
    loop[i] = seg[i] * Math.sin(u) + seg[bestL + i] * Math.cos(u);
  }
  return { loop, match: best };
}

const [input, outDir = 'assets/sounds'] = process.argv.slice(2);
if (!input) {
  console.error('usage: node scripts/cut-engine-recording.mjs <decoded.wav> [outDir]');
  process.exit(1);
}
const { rate, x: raw } = readWav(input);
const x = highPass(raw, rate, HIGH_PASS_HZ);
const at = (s) => Math.round(s * rate);

const { loop, match } = makeLoop(x.subarray(at(IDLE_FROM), at(IDLE_TO)), rate);
const gain = 10 ** (IDLE_RMS_DBFS / 20) / rms(loop);

const start = Float64Array.from(x.subarray(0, at(START_END)));
const fadeIn = at(0.005);
for (let i = 0; i < start.length; i++) {
  if (i < fadeIn) start[i] *= i / fadeIn;
  if (i >= at(FADE_FROM)) start[i] *= Math.cos(((i - at(FADE_FROM)) / (start.length - at(FADE_FROM))) * (Math.PI / 2));
}

const idleOut = loop.map((v) => softLimit(v * gain));
const startOut = start.map((v) => softLimit(v * gain));
writeWav(join(outDir, 'engine-idle.wav'), rate, idleOut);
writeWav(join(outDir, 'engine-start.wav'), rate, startOut);
console.log(`engine-start.wav: ${(startOut.length / rate).toFixed(2)} s, fades out from ${FADE_FROM} s`);
console.log(`engine-idle.wav: ${(idleOut.length / rate).toFixed(3)} s loop, join match ${match.toFixed(2)}`);
console.log(`gain ${(20 * Math.log10(gain)).toFixed(1)} dB, ${rate} Hz mono`);
