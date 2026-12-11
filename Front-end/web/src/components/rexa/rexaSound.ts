/**
 * Rexa's entrance: she says hi, out loud, in a girl's voice.
 *
 * Uses the browser's own speech (Web Speech API): no audio file to download and
 * nothing on the first paint. Only a FEMALE voice is ever used; when the device
 * has none we know of, she stays silent rather than greet in a man's voice.
 * Indian-English voices are preferred, then natural English ones.
 *
 * Plays only from a tap/click (opening the chat), which browsers allow. The
 * shopper can mute it; the choice is kept in localStorage. A fast re-open does
 * not greet again, so it never turns into noise.
 */
export const SOUND_STORAGE_KEY = 'rexa:sound';
const MIN_GAP_MS = 20_000;
const VOICE_WAIT_MS = 1_200;
let lastPlayed = 0;
let line = 0;

/** Short, cheeky, and spoken in under two seconds. */
export const HELLO_LINES = Object.freeze([
  'Yo rider! Rexa’s here.',
  'Heyy, look who rolled in!',
  'Ooh, a visitor. Let’s gooo!',
  'Rexa in the house. What are we building?',
  'Hi hi! Your ride called. It wants an upgrade.',
]);

// Known female voices across Chrome, Edge, Safari/iOS, Android and Windows.
// First match in this order wins, so the Indian-English and natural ones come first.
const PREFERRED: RegExp[] = [
  /neerja/i, /swara/i, /heera/i, /veena/i, /kalpana/i, /aditi/i, /raveena/i, // en-IN / hi-IN
  /(aria|jenny|sonia|libby|natasha|clara).*natural/i, // Edge natural
  /google uk english female/i, /google us english/i, // Chrome (the US one is female)
  /samantha/i, /\bava\b/i, /allison/i, /susan/i, /karen/i, /moira/i, /tessa/i, /fiona/i, /serena/i, /victoria/i, /\bzoe\b/i, /nicky/i, // Apple
  /zira/i, /hazel/i, /catherine/i, // Windows
  /female|woman|girl/i,
];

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

/** The best female English voice on this device, or null (then Rexa stays quiet). */
export function pickRexaVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const english = voices.filter((v) => /^(en|hi)/i.test(v.lang || ''));
  for (const re of PREFERRED) {
    const v = english.find((x) => re.test(x.name));
    if (v) return v;
  }
  return null;
}

function speech(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { speechSynthesis?: SpeechSynthesis; SpeechSynthesisUtterance?: unknown };
  return w.speechSynthesis && typeof w.SpeechSynthesisUtterance === 'function' ? w.speechSynthesis : null;
}

function say(synth: SpeechSynthesis, voice: SpeechSynthesisVoice, text: string): void {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.pitch = 1.2; // a touch brighter, playful
    u.rate = 1.05;
    u.volume = 0.9;
    synth.cancel();
    synth.speak(u);
  } catch { /* speech is a nice-to-have: never break the chat */ }
}

/**
 * Rexa says hi. Returns whether a greeting was started (false when muted, too
 * soon, or the browser has no speech). Voices can load a moment late, so it waits
 * briefly for them; if no female voice turns up, she stays silent.
 */
export function playRexaHello(now: number = Date.now()): boolean {
  if (!isSoundOn() || now - lastPlayed < MIN_GAP_MS) return false;
  const synth = speech();
  if (!synth) return false;
  lastPlayed = now;
  const text = HELLO_LINES[line++ % HELLO_LINES.length];

  const ready = pickRexaVoice(synth.getVoices?.() || []);
  if (ready) {
    say(synth, ready, text);
    return true;
  }
  // Voices not loaded yet (first use in Chrome): wait once, briefly.
  let done = false;
  const onVoices = () => {
    if (done) return;
    done = true;
    synth.removeEventListener?.('voiceschanged', onVoices);
    const v = pickRexaVoice(synth.getVoices?.() || []);
    if (v && isSoundOn()) say(synth, v, text);
  };
  synth.addEventListener?.('voiceschanged', onVoices);
  window.setTimeout(onVoices, VOICE_WAIT_MS);
  return true;
}

/** Stop her mid-sentence (chat closed or muted). */
export function stopRexaVoice(): void {
  try { speech()?.cancel(); } catch { /* ignore */ }
}

/** Test hook. */
export function _resetRexaSound(): void {
  lastPlayed = 0;
  line = 0;
}
