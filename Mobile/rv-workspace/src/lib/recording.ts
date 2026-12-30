/**
 * Call recordings: the rules the player follows, kept free of the audio part so
 * they can be tested and so this file loads on every installed version.
 *
 * The audio is GET /staff/calls/:id/recording (the server fetches it from Exotel
 * and passes Range through, so seeking works). The sign-in goes as a header, never
 * in the address. The server decides who may listen; the app follows `canPlay`
 * and shows the server's own words when it says no.
 *
 * Recordings are customers' private conversations: nothing here logs the address
 * or keeps the audio.
 */
import { OFFLINE_MESSAGE, SIGNED_OUT_MESSAGE, TIMEOUT_MESSAGE } from '../api/http';

export const recordingPath = (callId: string) => `/api/v1/staff/calls/${encodeURIComponent(callId)}/recording`;

export const LOAD_FAILED = 'The recording could not be loaded. Please try again.';
export const PLAY_FAILED = 'The recording stopped playing. Please try again.';
export const PAUSED_FOR_CALL = 'Paused. Press play to carry on.';

/** "0:05", "4:05", "1:02:03". Unknown or broken times show "0:00". */
export function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** Where a tap on the bar lands, in seconds, kept inside the recording. */
export function seekTarget(fraction: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(fraction)) return 0;
  return Math.min(duration, Math.max(0, fraction * duration));
}

/** A jump of `by` seconds (−10 / +10), kept inside the recording. */
export function skipTarget(now: number, by: number, duration: number): number {
  const end = Number.isFinite(duration) && duration > 0 ? duration : Math.max(0, now + by);
  return Math.min(end, Math.max(0, now + by));
}

export type Probe = { ok: true } | { ok: false; status: number; message: string };
type FetchLike = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean; status: number; json: () => Promise<unknown>;
}>;

/**
 * Asks the server for the first byte before the player starts. The player itself
 * only says "it failed", so this is how a refusal shows the server's own message
 * and a dead network says so plainly. Nothing of the audio is kept.
 */
export async function probeRecording(fetchFn: FetchLike, uri: string, headers: Record<string, string>, timeoutMs = 15_000): Promise<Probe> {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
  try {
    const res = await fetchFn(uri, { headers: { ...headers, Range: 'bytes=0-0' }, signal: ctrl?.signal });
    if (res.ok) return { ok: true };
    if (res.status === 401) return { ok: false, status: 401, message: SIGNED_OUT_MESSAGE };
    let message = '';
    try {
      const body = (await res.json()) as { message?: unknown } | null;
      if (body && typeof body.message === 'string') message = body.message.trim();
    } catch {
      // Not JSON: fall back to the plain wording below.
    }
    if (res.status >= 500 || !message) return { ok: false, status: res.status, message: LOAD_FAILED };
    return { ok: false, status: res.status, message };
  } catch (err) {
    const aborted = (err as { name?: string } | null)?.name === 'AbortError';
    return { ok: false, status: 0, message: aborted ? TIMEOUT_MESSAGE : OFFLINE_MESSAGE };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What the player should do on a status update, given whether the person asked it
 * to play. Android pauses for a phone call and then starts again on its own when
 * the call ends; a recording must not start talking by itself, so:
 *   playing, not asked       → pause it ('pause')
 *   stopped while asked      → it was interrupted (a call, the app left) ('interrupted')
 *   reached the end          → back to the start, stopped ('finished')
 * Right after Play is pressed the player briefly reports "not playing" while it
 * starts; `graceOver` is false then, and that is not an interruption.
 */
export type StatusLike = { playing: boolean; isLoaded: boolean; isBuffering: boolean; didJustFinish: boolean };
export type Step = 'none' | 'pause' | 'interrupted' | 'finished';
export function nextStep(s: StatusLike, wantPlaying: boolean, graceOver: boolean): Step {
  if (s.didJustFinish) return 'finished';
  if (s.playing && !wantPlaying) return 'pause';
  if (!s.playing && wantPlaying && graceOver && s.isLoaded && !s.isBuffering) return 'interrupted';
  return 'none';
}

/** How long after Play a "not playing" report is still the start-up, not a pause. */
export const START_GRACE_MS = 1500;

/**
 * Each press of Play is one run; stop() cancels it. Leaving the screen (or the app
 * going to the background) while the server is still being asked must not end
 * with a recording playing on a screen nobody is looking at.
 */
export function createRuns() {
  let n = 0;
  return {
    begin: () => ++n,
    cancel: () => { n += 1; },
    live: (run: number) => run === n,
  };
}

export type Source = { uri: string; headers: Record<string, string> };
export type Prepared =
  | { kind: 'cancelled' }
  | { kind: 'ready'; src: Source }
  | { kind: 'refused'; message: string }
  | { kind: 'failed' };

/**
 * Gets the address and asks the server first; an expired sign-in is refreshed
 * once. `live()` is checked after every wait, including after a failure, so a
 * cancelled run never reaches the player.
 */
export async function prepareRecording(
  deps: { source: () => Promise<Source>; probe: (src: Source) => Promise<Probe>; refresh: () => Promise<unknown> },
  live: () => boolean,
): Promise<Prepared> {
  try {
    let src = await deps.source();
    if (!live()) return { kind: 'cancelled' };
    let probe = await deps.probe(src);
    if (!live()) return { kind: 'cancelled' };
    if (!probe.ok && probe.status === 401) {
      await deps.refresh().catch(() => undefined);
      if (!live()) return { kind: 'cancelled' };
      src = await deps.source();
      if (!live()) return { kind: 'cancelled' };
      probe = await deps.probe(src);
      if (!live()) return { kind: 'cancelled' };
    }
    return probe.ok ? { kind: 'ready', src } : { kind: 'refused', message: probe.message };
  } catch {
    return live() ? { kind: 'failed' } : { kind: 'cancelled' };
  }
}
