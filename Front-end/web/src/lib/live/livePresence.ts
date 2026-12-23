/**
 * "I'm here" — tells the backend this visitor is on the site and gets both live counts
 * back in the same answer (Back-end/server/routes/presence.js).
 *
 *   - One beat about every 20 s, only while the tab is visible and somebody is using it.
 *     Hidden, closed or untouched for 10 minutes = not here: a last beacon, then silence.
 *   - One random id per browser, issued by the server and shared by its tabs, so a person
 *     with three tabs is one visitor.
 *   - Goes straight to the API host, not through /api: the proxy would run Vercel
 *     middleware for every beat. The host comes from NEXT_PUBLIC_API_URL, and lib/csp.ts
 *     allows it. A plain-text POST without cookies needs no CORS preflight.
 *   - Any failure is silent: the number disappears once it is too old to be true, and
 *     retries slow down. Nothing here can affect the page.
 */
import { safeLocal } from '@/lib/safeStorage';
import { apiOrigin } from './apiOrigin';
import { NO_COUNTS, onViewingChange, setLiveCounts, viewingProduct } from './liveCounts';

export const TOKEN_KEY = 'ab-live-id';
export const IDLE_MS = 10 * 60_000;
/** A number older than this is no longer "now". */
export const STALE_MS = 45_000;
const DEFAULT_EVERY_MS = 20_000;
const OFF_RETRY_MS = 60_000;
const MAX_BACKOFF_MS = 5 * 60_000;
/** Quick product-to-product browsing sends one beat, not one per page. */
const MIN_GAP_MS = 3_000;
const SETTLE_MS = 300;
const TIMEOUT_MS = 8_000;
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart'] as const;

interface BeatAnswer { on: boolean; token?: string; site?: number | null; product?: number | null; week?: number | null; viewers?: number | null; every?: number }

/** Starts counting this visitor. Returns stop(). */
export function startLivePresence(): () => void {
  const base = `${apiOrigin()}/api/v1/presence`;
  let memoryToken: string | null = null; // storage blocked: this tab counts on its own
  let timer: ReturnType<typeof setTimeout> | undefined;
  let everyMs = DEFAULT_EVERY_MS;
  let failures = 0;
  let lastBeatAt = -Infinity;
  let lastAnswerAt = -Infinity;
  let lastActiveAt = Date.now();
  /** The product our last beat was for; undefined = the server does not think we are here. */
  let present: string | null | undefined;
  let sending = false;
  let stopped = false;

  const token = () => safeLocal.get(TOKEN_KEY) ?? memoryToken;
  const isIdle = () => Date.now() - lastActiveAt >= IDLE_MS;
  const mayBeat = () => !stopped && document.visibilityState === 'visible' && !isIdle();

  const schedule = (delay: number) => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(tick, delay);
  };
  /** As soon as allowed: after a page change or on coming back. */
  const soon = () => schedule(Math.max(SETTLE_MS, lastBeatAt + MIN_GAP_MS - Date.now()));

  async function send(): Promise<void> {
    const product = viewingProduct();
    const left = present && present !== product ? present : undefined;
    lastBeatAt = Date.now();
    present = product;
    const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
    const res = await fetch(`${base}/beat`, {
      method: 'POST',
      body: JSON.stringify({ t: token() ?? undefined, p: product ?? undefined, left }),
      headers: { 'Content-Type': 'text/plain' },
      credentials: 'omit',
      cache: 'no-store',
      priority: 'low',
      signal,
    } as RequestInit);
    if (!res.ok) throw new Error(`live count ${res.status}`);
    const answer = (await res.json()) as BeatAnswer;
    if (stopped) return;
    failures = 0;
    if (!answer.on) {
      // Switched off, or on so recently that this server has not noticed yet.
      everyMs = OFF_RETRY_MS;
      setLiveCounts(NO_COUNTS);
      return;
    }
    if (answer.token) {
      memoryToken = answer.token;
      safeLocal.set(TOKEN_KEY, answer.token);
    }
    lastAnswerAt = Date.now();
    everyMs = answer.every && answer.every >= 5 ? answer.every * 1000 : DEFAULT_EVERY_MS;
    // Hidden or idle meanwhile: the answer is right, but nobody is looking.
    setLiveCounts({ site: answer.site ?? null, product: answer.product ?? null, productId: product, week: answer.week ?? null, viewers: answer.viewers ?? null });
  }

  /** The first beat of a browser gets its id; tabs opened together must not each get one. */
  async function sendOnceForNewId(): Promise<void> {
    if (!token() && navigator.locks) await navigator.locks.request(TOKEN_KEY, send);
    else await send();
  }

  async function tick(): Promise<void> {
    if (!mayBeat()) {
      if (isIdle()) { goAway(); setLiveCounts(NO_COUNTS); }
      return;
    }
    if (sending) return;
    sending = true;
    try {
      await sendOnceForNewId();
    } catch {
      failures += 1;
      if (Date.now() - lastAnswerAt > STALE_MS) setLiveCounts(NO_COUNTS);
    } finally {
      sending = false;
    }
    // The visitor moved on while this was in flight.
    if (present !== undefined && present !== viewingProduct()) return soon();
    // ±10%, so visitors who arrive together do not beat together for ever.
    const wait = Math.min(everyMs * 2 ** failures, MAX_BACKOFF_MS);
    schedule(wait * (0.9 + Math.random() * 0.2));
  }

  /** Tell the server once that this tab is no longer being looked at. */
  function goAway(): void {
    clearTimeout(timer);
    if (present === undefined) return;
    const body = JSON.stringify({ t: token() ?? undefined, p: present ?? undefined });
    present = undefined;
    try {
      navigator.sendBeacon?.(`${base}/leave`, body);
    } catch { /* the server's time-out covers it */ }
  }

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') return goAway();
    lastActiveAt = Date.now();
    // Back after a while: the old number is history until a new one arrives.
    if (Date.now() - lastAnswerAt > STALE_MS) setLiveCounts(NO_COUNTS);
    return soon();
  };
  const onActivity = () => {
    const wasIdle = isIdle();
    lastActiveAt = Date.now();
    if (wasIdle && document.visibilityState === 'visible') onVisibility();
  };
  const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) onVisibility(); };

  const stopViewing = onViewingChange(() => { if (mayBeat()) soon(); });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', goAway);
  window.addEventListener('pageshow', onPageShow);
  ACTIVITY.forEach((e) => window.addEventListener(e, onActivity, { passive: true, capture: true }));
  schedule(0);

  return () => {
    goAway();
    stopped = true;
    clearTimeout(timer);
    stopViewing();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', goAway);
    window.removeEventListener('pageshow', onPageShow);
    ACTIVITY.forEach((e) => window.removeEventListener(e, onActivity, { capture: true }));
    setLiveCounts(NO_COUNTS);
  };
}
