/**
 * Unsent words per chat (and per thread), like the website's Team Chat
 * (Front-end/web/src/components/chat/chatDrafts.ts): leave a chat, close the
 * app, come back — the words, who was @mentioned and any files still waiting
 * to send are there. Sending clears it.
 *
 * Kept in one small JSON file in the app's documents folder (expo-file-system,
 * already in the app — no new native module, so an over-the-air update can
 * never reach a phone whose app lacks it). On the web preview: localStorage.
 * Every read and write is wrapped: a broken or full disk never stops typing
 * or sending; the draft then lasts until the app is closed.
 *
 * Drafts older than DRAFT_TTL_MS are dropped when the file is read.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import type { LocalFile, RecentOrder } from '../api/types';

export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const WRITE_AFTER_MS = 400;

export type DraftMention = { id: string; name: string };
/** An order waiting to be linked: enough to show its chip. */
export type DraftOrder = Pick<RecentOrder, 'id' | 'code'>;
export type Draft = { text: string; mentions: DraftMention[]; files: LocalFile[]; mentionTeams?: string[]; orders?: DraftOrder[]; savedAt: number };

/** Where drafts live. Swappable for tests. */
export type DraftBackend = { read: () => Promise<string | null>; write: (json: string) => Promise<void> };

export function draftKey(userId: string, channelId: string, threadRoot?: string | null): string {
  if (!userId || !channelId) return '';
  return `${userId}:${channelId}${threadRoot ? `:t:${threadRoot}` : ''}`;
}

export const isEmptyDraft = (d: Pick<Draft, 'text' | 'files' | 'orders'> | null | undefined) => !d || (!d.text.trim() && !d.files.length && !d.orders?.length);

let backend: DraftBackend | null = null;
let all: Record<string, Draft> = {};
let loaded = false;
let loading: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version += 1;
  listeners.forEach((l) => l());
};

function defaultBackend(): DraftBackend {
  // Lazy, so tests and the web preview never touch the native module.
  if (Platform.OS === 'web') {
    const KEY = 'rv-chats-drafts';
    return {
      read: async () => globalThis.localStorage?.getItem(KEY) ?? null,
      write: async (json) => globalThis.localStorage?.setItem(KEY, json),
    };
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const file = () => new File(Paths.document, 'chat-drafts.json');
  return {
    read: async () => (file().exists ? file().text() : null),
    write: async (json) => {
      const f = file();
      if (!f.exists) f.create();
      await f.write(json);
    },
  };
}

function clean(raw: unknown, now: number): Record<string, Draft> {
  const out: Record<string, Draft> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, Partial<Draft>>)) {
    if (!v || typeof v.text !== 'string' || typeof v.savedAt !== 'number' || now - v.savedAt > DRAFT_TTL_MS) continue;
    const d: Draft = {
      text: v.text,
      mentions: Array.isArray(v.mentions) ? v.mentions.filter((m) => m && typeof m.id === 'string' && typeof m.name === 'string') : [],
      files: Array.isArray(v.files) ? v.files.filter((f) => f && typeof f.uri === 'string' && typeof f.name === 'string') : [],
      ...(Array.isArray(v.mentionTeams) ? { mentionTeams: v.mentionTeams.filter((t) => typeof t === 'string') } : {}),
      ...(Array.isArray(v.orders) ? { orders: v.orders.filter((o) => o && typeof o.id === 'string' && typeof o.code === 'string') } : {}),
      savedAt: v.savedAt,
    };
    if (!isEmptyDraft(d)) out[k] = d;
  }
  return out;
}

/** Read the drafts file once (later calls wait for the same read). */
export function loadDrafts(now = Date.now()): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = (async () => {
      try {
        backend ??= defaultBackend();
        const raw = await backend.read();
        // Anything typed before the file was read wins over the file.
        all = { ...clean(raw ? JSON.parse(raw) : null, now), ...all };
      } catch {
        /* unreadable: start empty */
      }
      loaded = true;
      emit();
    })();
  }
  return loading;
}

function scheduleWrite() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flushDrafts(), WRITE_AFTER_MS);
}

/** Write now (also called when the app goes to the background). */
export async function flushDrafts(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  try {
    backend ??= defaultBackend();
    await backend.write(JSON.stringify(all));
  } catch {
    /* full or broken disk: the copy in memory lasts until the app closes */
  }
}

export function getDraft(key: string): Draft | null {
  return (key && all[key]) || null;
}

export function setDraft(key: string, d: Omit<Draft, 'savedAt'>, now = Date.now()): void {
  if (!key) return;
  const prev = all[key];
  if (isEmptyDraft(d)) {
    if (!prev) return;
    delete all[key];
  } else {
    if (prev && sameDraft(prev, d)) return;
    all = { ...all, [key]: { ...d, savedAt: now } };
  }
  scheduleWrite();
  emit();
}

const placed = new Map<string, number>();
/**
 * Put words or files in a chat's box from OUTSIDE it (shared from another app,
 * "Reply privately"). The box may already be open under this screen with its own
 * copy, so `draftRev` changes and it starts again from the draft.
 */
export function placeDraft(key: string, d: Omit<Draft, 'savedAt'>, now = Date.now()): void {
  if (!key) return;
  placed.set(key, (placed.get(key) ?? 0) + 1);
  setDraft(key, d, now);
}
export const draftRev = (key: string): number => placed.get(key) ?? 0;

export function clearDraft(key: string): void {
  if (!key || !all[key]) return;
  const { [key]: _gone, ...rest } = all;
  all = rest;
  scheduleWrite();
  emit();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Re-render when any draft changes; `ready` once the file has been read. */
export function useDrafts(): { ready: boolean; get: (key: string) => Draft | null } {
  useSyncExternalStore(subscribe, () => version, () => version);
  if (!loaded) void loadDrafts();
  return { ready: loaded, get: getDraft };
}

/** Write the drafts file as soon as the app leaves the screen (it may be killed in the background). */
export function useSaveDraftsInBackground(): void {
  useEffect(() => {
    void loadDrafts();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void flushDrafts();
    });
    return () => sub.remove();
  }, []);
}

/** For tests. */
export function resetDrafts(b: DraftBackend | null = null): void {
  if (timer) clearTimeout(timer);
  timer = null;
  backend = b;
  all = {};
  loaded = false;
  loading = null;
  emit();
}

/** Same words, files, orders and @mentions — swapping one file or mention for another is a change. */
export function sameDraft(a: Omit<Draft, 'savedAt'>, b: Omit<Draft, 'savedAt'>): boolean {
  const ids = (xs: { uri?: string; id?: string }[]) => xs.map((x) => x.uri ?? x.id ?? '').join('\n');
  return a.text === b.text && ids(a.files) === ids(b.files) && ids(a.mentions) === ids(b.mentions)
    && ids(a.orders ?? []) === ids(b.orders ?? []) && (a.mentionTeams ?? []).join() === (b.mentionTeams ?? []).join();
}

/** Every local file a saved draft still points at (Clear cache must keep these). */
export function draftFileUris(): string[] {
  return Object.values(all).flatMap((d) => d.files.map((f) => f.uri));
}
