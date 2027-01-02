/**
 * Sends the notes (notes.ts) to our own server in small batches.
 *
 *   - A few seconds after something happens, or as a beacon when the page is hidden or
 *     closed. Nothing on the page ever waits for it.
 *   - Straight to the API host, like lib/live/livePresence.ts and for the same reasons.
 *   - A failed batch is sent again with the next one; the server drops repeats (each
 *     note has a number), so nothing is counted twice.
 *   - Every failure is silent.
 */
import apiClient from '@/lib/api';
import { apiOrigin } from '@/lib/live/apiOrigin';
import { cleanPath, cleanText } from '@/lib/trackingPrivacy';
import { onChoiceChange, visitChoice } from './choice';
import { note as leaveNote, startNotes, type Note } from './notes';
import { openedOn, visitSource } from './source';
import { currentVisit, forgetVisit, IDLE_MS, randomId, type VisitIds } from './visitIds';

const SEND_AFTER_MS = 5_000;
const MAX_BACKOFF_MS = 5 * 60_000;
const TIMEOUT_MS = 8_000;
/** The server's limit for one batch; older notes are dropped first past MAX_QUEUE. */
const MAX_BATCH = 50;
const MAX_QUEUE = 100;

interface Queued extends VisitIds { n0: number; note: Note }

export interface Recorder {
  setUser(id: string | null): void;
  stop(): void;
}

export function startRecorder(initialUser: string | null): Recorder {
  const base = `${apiOrigin()}/api/v1/visits`;
  const tab = randomId(4);
  const { source, campaign } = visitSource(openedOn(), document.referrer);
  let queue: Queued[] = [];
  let count = 0;
  let user = initialUser;
  let linked = '';
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;
  let stopped = false;
  let firstVisit: string | null = null;
  let lastNote = 0;

  /** Notes of one visit (a visit can end while notes are waiting), as the server reads them. */
  function nextBatch(): { body: string; sent: Queued[] } | null {
    const first = queue[0];
    if (!first) return null;
    const sent = queue.filter((q) => q.visit === first.visit).slice(0, MAX_BATCH);
    // The latest answer decides, also for notes made before it.
    const agreed = visitChoice() === 'yes';
    const ids = [...sent].reverse().find((q) => q.visitor) ?? first;
    const now = Date.now();
    return {
      sent,
      body: JSON.stringify({
        s: first.visit,
        b: tab,
        c: agreed ? 1 : 0,
        v: agreed ? ids.visitor ?? undefined : undefined,
        r: agreed && ids.returning ? 1 : 0,
        u: user ? 1 : 0,
        src: first.visit === firstVisit ? source ?? undefined : undefined,
        cmp: first.visit === firstVisit && campaign ? campaign.slice(0, 60) : undefined,
        e: sent.map(({ n0, note }) => ({ k: note.k, n0, ago: Math.max(0, now - note.at), ...note.d })),
      }),
    };
  }

  const drop = (sent: Queued[]) => { queue = queue.filter((q) => !sent.includes(q)); };

  const schedule = (delay: number) => {
    if (timer || stopped) return;
    timer = setTimeout(() => { timer = undefined; void send(); }, delay);
  };

  async function send(): Promise<void> {
    const batch = nextBatch();
    if (!batch || sending || stopped) return;
    sending = true;
    const { visit } = batch.sent[0];
    try {
      const res = await fetch(`${base}/batch`, {
        method: 'POST',
        body: batch.body,
        headers: { 'Content-Type': 'text/plain' },
        credentials: 'omit',
        cache: 'no-store',
        keepalive: true,
        priority: 'low',
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(TIMEOUT_MS) : undefined,
      } as RequestInit);
      // 4xx: the same batch would be refused again. 429 and 5xx pass.
      if (!res.ok && (res.status === 429 || res.status >= 500)) throw new Error(`visits ${res.status}`);
      failures = 0;
      drop(batch.sent);
      if (res.status === 204) void link(visit);
    } catch {
      failures += 1;
    } finally {
      sending = false;
    }
    if (queue.length) schedule(Math.min(SEND_AFTER_MS * 2 ** failures, MAX_BACKOFF_MS));
  }

  /** After a yes and a login: tell the server whose visit this is. It reads who from the login. */
  async function link(visit: string): Promise<void> {
    const key = `${visit}:${user}`;
    if (!user || linked === key || visitChoice() !== 'yes') return;
    linked = key;
    try {
      await apiClient.post('/journey/link', { visit }, { background: true, retries: 0 });
    } catch {
      linked = ''; // tried again with the next batch
    }
  }

  /** Leaving: everything that is waiting, without holding the page. */
  function sendNow(): void {
    clearTimeout(timer);
    timer = undefined;
    for (let batch = nextBatch(); batch; batch = nextBatch()) {
      let accepted = false;
      try { accepted = navigator.sendBeacon?.(`${base}/batch`, batch.body) ?? false; } catch { /* kept */ }
      if (!accepted) return;
      drop(batch.sent);
    }
  }

  const stopNotes = startNotes((note) => {
    const d = { ...note.d };
    if (typeof d.p === 'string') d.p = cleanPath(d.p.split(/[?#]/)[0]);
    if (typeof d.q === 'string') d.q = cleanText(d.q).slice(0, 200);
    const ids = currentVisit(note.at);
    firstVisit ??= ids.visit;
    lastNote = note.at;
    queue.push({ ...ids, n0: count++, note: { ...note, d } });
    if (queue.length > MAX_QUEUE) queue.shift();
    schedule(SEND_AFTER_MS);
  });

  const stopChoice = onChoiceChange(() => {
    if (visitChoice() === 'yes') { currentVisit(); return; }
    linked = '';
    const known = forgetVisit();
    if (known) forgetOnServer(known);
  });

  /**
   * The page went out of sight (closed, or another tab): that ends the time spent on it.
   * Not when the visit is already over, or closing an old tab would start a new one.
   */
  const onHidden = () => {
    if (document.visibilityState !== 'hidden') return;
    if (lastNote && Date.now() - lastNote < IDLE_MS) leaveNote('hide');
    sendNow();
  };
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', sendNow);

  return {
    setUser(id) { user = id; },
    stop() {
      sendNow();
      stopped = true;
      clearTimeout(timer);
      stopNotes();
      stopChoice();
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', sendNow);
    },
  };
}

/** Best effort: the ids are already gone from this browser either way. */
export function forgetOnServer({ visitor, visit }: { visitor: string; visit: string }): void {
  void fetch(`${apiOrigin()}/api/v1/visits/forget`, {
    method: 'POST',
    body: JSON.stringify({ v: visitor, s: visit }),
    headers: { 'Content-Type': 'text/plain' },
    credentials: 'omit',
    keepalive: true,
  }).catch(() => {});
}
