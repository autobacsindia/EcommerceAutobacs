/**
 * Synthesise the garage Hilux's seamless idle loop (4-cylinder diesel, ~830 rpm).
 * Our own generated audio: no third-party recording, no licence to track.
 *
 *   node scripts/make-engine-idle.mjs assets/sounds/engine-idle.wav
 *
 * Kept as WAV on purpose (~90 KB): AAC/MP3 add encoder padding at the ends,
 * which turns a seamless loop into one that clicks every two seconds.
 *
 * Seamless: the loop is a whole number of firing cycles, every per-event
 * random value comes from a fixed seed, and the filters run circularly so the
 * last sample flows into the first. The voice is shared with the start-up
 * (engine-voice.mjs), so the hand-off from start-up to idle is the same engine.
 */
import { IDLE_CYCLE, IDLE_RPM, RATE, finish, firing, hum, makeRng, shapeForPhone, writeWav } from './engine-voice.mjs';

const CYCLES = 56;            // multiple of 4 so the cylinder pattern repeats cleanly
const N = IDLE_CYCLE * CYCLES; // 44 800 samples ≈ 2.03 s

const rng = makeRng(20261130);
const out = new Float64Array(N);
const add = (i, v) => { out[((i % N) + N) % N] += v; };

for (let c = 0; c < CYCLES; c++) {
  firing(add, c * IDLE_CYCLE + Math.round(rng.noise() * 6), c % 4, rng);
}
const w = (2 * Math.PI) / IDLE_CYCLE; // firing-rate phase per sample
for (let i = 0; i < N; i++) out[i] += 0.18 * hum(w * i) + 0.03 * rng.noise();

const file = process.argv[2] || 'engine-idle.wav';
writeWav(file, finish(shapeForPhone(out, { circular: true })));
console.log(`${file}: ${(N / RATE).toFixed(3)} s, ${RATE} Hz mono, ${CYCLES} firings at ${IDLE_RPM.toFixed(0)} rpm`);
