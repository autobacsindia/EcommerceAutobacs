'use client';

/**
 * Unsent words, per conversation (and per thread), like every chat app:
 * type something, open another page or reload, come back — it is still there.
 *
 * - The words (with their *formatting* markers), who was @mentioned, the
 *   linked orders and the quoted message are kept in localStorage, per
 *   signed-in person, so a reload or a closed tab does not lose them.
 * - Files waiting to be sent cannot go into localStorage (they are File
 *   objects, often megabytes); they are kept in memory for as long as the tab
 *   is open, so switching conversations or pages inside the panel keeps them.
 * - Storage that is full, blocked (private window) or broken never stops
 *   typing or sending: every access is wrapped, and the draft then lasts only
 *   until the tab is closed.
 *
 * Drafts older than DRAFT_TTL_MS are dropped the next time drafts are read,
 * so an abandoned sentence does not haunt a conversation forever.
 */
import { useMemo, useSyncExternalStore } from 'react';
import type { RecentOrder } from '@/hooks/queries/useTeamChat';

const PREFIX = 'roavion-chat-draft:';
export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** A person picked from the @ list: their id is what notifies them; the name proves it is still in the text. */
export type DraftMention = { id: string; name: string };
/** The quoted message, small enough to show the "Quoting …" strip again. */
export type DraftQuote = { id: string; text: string; senderName: string | null; system?: boolean };
export type DraftOrder = RecentOrder;

export type ChatDraft = {
  text: string;
  mentions: DraftMention[];
  mentionTeams: string[];
  orders: DraftOrder[];
  quote: DraftQuote | null;
  savedAt: number;
};

/** "<user>:<channel>" or "<user>:<channel>:t:<thread root>". Empty when there is no user yet. */
export function draftKey(userId: string, channelId: string, threadRoot?: string | null): string {
  if (!userId || !channelId) return '';
  return `${userId}:${channelId}${threadRoot ? `:t:${threadRoot}` : ''}`;
}

/** Nothing worth keeping: no words, no orders, no quote. */
export function isEmptyDraft(d: Pick<ChatDraft, 'text' | 'orders' | 'quote'> | null | undefined): boolean {
  return !d || (!d.text.trim() && !d.orders.length && !d.quote);
}

// ---- in-memory side (files, and a mirror of the stored drafts) ----

const memory = new Map<string, ChatDraft>();
const files = new Map<string, File[]>();
const listeners = new Set<() => void>();
let version = 0;
let loadedFor: string | null = null;

function emit() {
  version += 1;
  listeners.forEach((l) => l());
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function parse(raw: string | null): ChatDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<ChatDraft>;
    if (typeof d?.text !== 'string') return null;
    return {
      text: d.text,
      mentions: Array.isArray(d.mentions) ? d.mentions.filter((m) => m && typeof m.id === 'string' && typeof m.name === 'string') : [],
      mentionTeams: Array.isArray(d.mentionTeams) ? d.mentionTeams.filter((t) => typeof t === 'string') : [],
      orders: Array.isArray(d.orders) ? d.orders.filter((o) => o && typeof o.id === 'string') : [],
      quote: d.quote && typeof d.quote.id === 'string' ? d.quote : null,
      savedAt: typeof d.savedAt === 'number' ? d.savedAt : 0,
    };
  } catch {
    return null;
  }
}

/** Read every stored draft of this person into memory once (and drop stale ones). */
function loadAll(userId: string, now = Date.now()) {
  if (!userId || loadedFor === userId) return;
  loadedFor = userId;
  const s = storage();
  if (!s) return;
  try {
    const mine = `${PREFIX}${userId}:`;
    const keys: string[] = [];
    for (let i = 0; i < s.length; i += 1) {
      const k = s.key(i);
      if (k?.startsWith(mine)) keys.push(k);
    }
    for (const k of keys) {
      const d = parse(s.getItem(k));
      if (!d || isEmptyDraft(d) || now - d.savedAt > DRAFT_TTL_MS) s.removeItem(k);
      else memory.set(k.slice(PREFIX.length), d);
    }
  } catch {
    /* unreadable storage: start empty */
  }
}

export function readDraft(key: string, now = Date.now()): ChatDraft | null {
  if (!key) return null;
  loadAll(key.split(':')[0], now);
  const d = memory.get(key) ?? null;
  if (d && now - d.savedAt > DRAFT_TTL_MS) {
    clearDraft(key);
    return null;
  }
  return d;
}

/** Save (or, when empty, remove) a draft. Never throws. */
export function saveDraft(key: string, draft: Omit<ChatDraft, 'savedAt'>, now = Date.now()): void {
  if (!key) return;
  loadAll(key.split(':')[0], now);
  if (isEmptyDraft(draft)) {
    clearDraft(key, { keepFiles: true });
    return;
  }
  const full: ChatDraft = { ...draft, savedAt: now };
  const prev = memory.get(key);
  memory.set(key, full);
  try {
    storage()?.setItem(`${PREFIX}${key}`, JSON.stringify(full));
  } catch {
    /* quota or blocked: the in-memory copy still lasts this tab */
  }
  // Only the list cares, and only about "has a draft" / its first words.
  if (!prev || prev.text !== full.text || isEmptyDraft(prev) !== isEmptyDraft(full)) emit();
}

export function clearDraft(key: string, { keepFiles = false }: { keepFiles?: boolean } = {}): void {
  if (!key) return;
  const had = memory.delete(key);
  if (!keepFiles) files.delete(key);
  try {
    storage()?.removeItem(`${PREFIX}${key}`);
  } catch {
    /* nothing to do */
  }
  if (had) emit();
}

/** Files still waiting to be sent — memory only (see the note at the top). */
export function readDraftFiles(key: string): File[] {
  return (key && files.get(key)) || [];
}
export function saveDraftFiles(key: string, list: File[]): void {
  if (!key) return;
  if (list.length) files.set(key, list);
  else files.delete(key);
}

/** For tests: forget everything held in memory. */
export function resetDraftMemory(): void {
  memory.clear();
  files.clear();
  loadedFor = null;
  emit();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  // Another tab of the same panel saved or sent: show its draft label here too.
  const onStorage = (e: StorageEvent) => {
    if (e.key && !e.key.startsWith(PREFIX)) return;
    const key = e.key?.slice(PREFIX.length);
    if (key) {
      const d = parse(e.newValue);
      if (d && !isEmptyDraft(d)) memory.set(key, d);
      else memory.delete(key);
    }
    emit();
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/**
 * The words of each conversation's draft, for the "Draft:" label in the list —
 * channel id → first words. Thread drafts are not listed (the thread shows them).
 */
export function useDraftPreviews(userId: string): Map<string, string> {
  const v = useSyncExternalStore(subscribe, () => version, () => -1);
  return useMemo(() => {
    const out = new Map<string, string>();
    // -1: the server render (no storage there), so the first client render matches it.
    if (!userId || v < 0) return out;
    loadAll(userId);
    const mine = `${userId}:`;
    for (const [key, d] of memory) {
      if (!key.startsWith(mine) || key.includes(':t:') || isEmptyDraft(d)) continue;
      out.set(key.slice(mine.length), d.text.trim() || (d.quote ? 'Quoted message' : d.orders.length ? 'Linked order' : ''));
    }
    return out;
  }, [v, userId]);
}
