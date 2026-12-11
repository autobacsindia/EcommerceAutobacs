/**
 * Rexa's entrance: a two-blip motorbike throttle rev ("vroom-VROOM"), made with
 * the Web Audio API — no audio file to download, nothing on the first paint.
 *
 * Plays only from a tap/click (opening the chat), which browsers allow. The
 * shopper can mute it; the choice is kept in localStorage. A fast re-open does
 * not rev again, so it never turns into noise.
 */
export const SOUND_STORAGE_KEY = 'rexa:sound';
const MIN_GAP_MS = 20_000;
let lastPlayed = 0;
let ctx: AudioContext | null = null;

export function isSoundOn(): boolean {
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSoundOn(on: boolean): void {
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, on ? 'on' : 'off');
  } catch { /* private mode: the choice lasts for this page only */ }
}

type AudioCtor = typeof AudioContext;

function audioContext(): AudioContext | null {
  if (ctx) return ctx;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  const Ctor = w.AudioContext || w.webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    return null;
  }
  return ctx;
}

/** Soft-clip curve: the growl of an exhaust instead of a clean tone. */
function growlCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

/** One throttle blip: engine pitch climbs, then falls back to idle. */
function blip(ac: AudioContext, out: AudioNode, start: number, peakHz: number, length: number, level: number) {
  const idle = 42;
  const engine = ac.createOscillator();
  engine.type = 'sawtooth';
  const sub = ac.createOscillator();
  sub.type = 'square';

  // Fast rumble on top of the pitch: the "putt-putt" of the cylinders.
  const firing = ac.createOscillator();
  firing.type = 'square';
  const firingDepth = ac.createGain();
  firing.connect(firingDepth);

  const rise = start + length * 0.32;
  const end = start + length;
  for (const [osc, mult] of [[engine, 1], [sub, 0.5]] as const) {
    osc.frequency.setValueAtTime(idle * mult, start);
    osc.frequency.exponentialRampToValueAtTime(peakHz * mult, rise);
    osc.frequency.exponentialRampToValueAtTime(idle * 1.3 * mult, end);
    firingDepth.connect(osc.frequency);
  }
  firing.frequency.setValueAtTime(18, start);
  firing.frequency.exponentialRampToValueAtTime(peakHz / 3, rise);
  firing.frequency.exponentialRampToValueAtTime(20, end);
  firingDepth.gain.setValueAtTime(idle * 0.35, start);

  const tone = ac.createBiquadFilter();
  tone.type = 'lowpass';
  tone.Q.value = 6;
  tone.frequency.setValueAtTime(380, start);
  tone.frequency.exponentialRampToValueAtTime(2600, rise);
  tone.frequency.exponentialRampToValueAtTime(500, end);

  const amp = ac.createGain();
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(level, start + 0.04);
  amp.gain.setValueAtTime(level, rise);
  amp.gain.exponentialRampToValueAtTime(0.0001, end);

  engine.connect(tone);
  sub.connect(tone);
  tone.connect(amp);
  amp.connect(out);
  for (const o of [engine, sub, firing]) {
    o.start(start);
    o.stop(end + 0.05);
  }
}

/** Rev on open. Silent if muted, unsupported, or it just played. Never throws. */
export function playRexaRev(now: number = Date.now()): boolean {
  if (!isSoundOn() || now - lastPlayed < MIN_GAP_MS) return false;
  const ac = audioContext();
  if (!ac) return false;
  try {
    if (ac.state === 'suspended') void ac.resume();
    lastPlayed = now;
    const t = ac.currentTime + 0.02;

    const growl = ac.createWaveShaper();
    growl.curve = growlCurve(60);
    growl.oversample = '4x';
    const master = ac.createGain();
    master.gain.value = 0.22;
    growl.connect(master);
    master.connect(ac.destination);

    blip(ac, growl, t, 120, 0.42, 0.55); // vroom
    blip(ac, growl, t + 0.38, 190, 0.95, 0.8); // VROOM
    return true;
  } catch {
    return false;
  }
}

/** Tests only. */
export function _resetRexaSound(): void {
  lastPlayed = 0;
  ctx = null;
}
