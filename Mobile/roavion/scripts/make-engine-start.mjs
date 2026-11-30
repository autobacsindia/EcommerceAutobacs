/**
 * Synthesise the garage Hilux's start-up: the starter motor cranks, the diesel
 * catches with a rough clatter, revs up, and settles to idle. Our own
 * generated audio: no third-party recording, no licence to track.
 *
 *   node scripts/make-engine-start.mjs assets/sounds/engine-start.wav
 *
 * Timeline (seconds):
 *   0.00  starter engages (clunk), cranks ~ 200 rpm: "rr-rr-rr-rr"
 *   1.00  first firings catch; the starter lets go at 1.15
 *   1.45  revs flare to ~1500 rpm, then settle toward idle (827 rpm)
 *   2.80  the app brings in the idle loop here (START_IDLE_HANDOFF_MS)
 *   2.80-3.30  this clip fades out under the idle loop, so there is no gap
 *
 * If this timeline changes, update START_IDLE_HANDOFF_MS in src/garage/useEngineSound.ts.
 */
import { IDLE_RPM, RATE, finish, firing, hum, makeRng, shapeForPhone, writeWav } from './engine-voice.mjs';

const LENGTH = 3.3;
const CATCH = 1.0;
const STARTER_OFF = 1.15;
const FADE_FROM = 2.8;
const N = Math.round(RATE * LENGTH);

const rng = makeRng(20261201);
const out = new Float64Array(N);
const add = (i, v) => { if (i >= 0 && i < N) out[i] += v; };

// Engine speed over time (rpm): the starter's slow crank, then the catch, flare and settle.
function rpmAt(t) {
  if (t < CATCH) return 200;
  const u = t - CATCH;
  const flare = 1500 * (1 - Math.exp(-u / 0.12));            // revs up quickly once it fires
  const settle = (flare - IDLE_RPM) * Math.exp(-Math.max(0, u - 0.45) / 0.35);
  return u < 0.45 ? Math.max(300, flare) : IDLE_RPM + settle;
}

// --- Starter motor: a geared whine whose pitch and level dip on each compression stroke.
let starterPhase = 0;
let crankPhase = 0;
for (let i = 0; i < Math.round(RATE * STARTER_OFF); i++) {
  const t = i / RATE;
  const compress = (1 - Math.cos(2 * Math.PI * crankPhase)) / 2; // 0..1, peaks on each compression
  const pitch = 165 * (1 - 0.14 * compress);
  starterPhase += (2 * Math.PI * pitch) / RATE;
  crankPhase += (rpmAt(t) / 30) / RATE;                          // compressions per second
  const env = Math.min(1, t / 0.04) * (t > STARTER_OFF - 0.06 ? (STARTER_OFF - t) / 0.06 : 1);
  let whine = 0;
  for (let h = 1; h <= 8; h++) whine += Math.sin(h * starterPhase) / h;
  out[i] += env * (0.55 + 0.45 * (1 - compress)) * (0.22 * whine + 0.05 * rng.noise());
}
// The starter's engage clunk.
for (let n = 0; n < RATE * 0.03; n++) add(n, 0.6 * Math.exp(-n / (RATE * 0.006)) * rng.noise());

// --- Combustion: firings timed by the engine speed. Cold first firings clatter hardest.
let phase = 0;
let cyl = 0;
let fired = 0;
for (let i = Math.round(RATE * CATCH); i < N; i++) {
  const t = i / RATE;
  phase += (rpmAt(t) / 30) / RATE;
  if (phase >= 1) {
    phase -= 1;
    const rough = Math.exp(-fired / 10);           // the first few are loud and ragged
    const load = Math.min(1.4, rpmAt(t) / IDLE_RPM);
    firing(add, i + Math.round(rng.noise() * 10 * rough), cyl, rng,
      { gain: (0.9 + 0.4 * rough) * load, knock: 1 + 1.2 * rough });
    cyl = (cyl + 1) % 4;
    fired += 1;
  }
}
// Harmonic hum that follows the engine speed once it's running.
let humPhase = 0;
for (let i = Math.round(RATE * CATCH); i < N; i++) {
  const t = i / RATE;
  humPhase += (2 * Math.PI * (rpmAt(t) / 30)) / RATE;
  const fadeIn = Math.min(1, (t - CATCH) / 0.2);
  out[i] += fadeIn * (0.18 * hum(humPhase) + 0.03 * rng.noise());
}

// Fade out under the idle loop.
const shaped = finish(shapeForPhone(out, { circular: false }));
for (let i = Math.round(RATE * FADE_FROM); i < N; i++) {
  const u = (i / RATE - FADE_FROM) / (LENGTH - FADE_FROM);
  shaped[i] *= Math.cos((u * Math.PI) / 2);
}

const file = process.argv[2] || 'engine-start.wav';
writeWav(file, shaped);
console.log(`${file}: ${LENGTH.toFixed(2)} s, ${RATE} Hz mono, catches at ${CATCH} s, ${fired} firings`);
