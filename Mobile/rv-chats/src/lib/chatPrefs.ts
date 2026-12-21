/**
 * This phone's own chat-list choices: which chats are pinned to the top, and
 * when the Calls tab was last looked at (missed calls after that get a badge).
 *
 * Pinning is personal and per phone (like WhatsApp on a second device) — the
 * server has no "pinned chat" field and the website's sidebar keeps its own
 * order, so nothing here is sent anywhere. Muting is NOT kept here: it is the
 * server's per-chat notify setting (All / @ only / Off), the same one the
 * website uses, so a muted chat is quiet on every device.
 *
 * Stored like drafts: one small JSON file (expo-file-system, already in the
 * app); localStorage on the web preview. Keyed by user id so two accounts on
 * one phone keep separate pins. A broken disk never blocks the list — the pins
 * then last until the app closes.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { withRecent } from './emoji';

/** WhatsApp allows three; a staff list with team spaces earns a couple more. */
export const MAX_PINNED = 5;

export type PrefsBackend = { read: () => Promise<string | null>; write: (json: string) => Promise<void> };
/** archived: per person, chat id → the last message seq when it was archived (a newer message brings it back). */
type Prefs = { pinned: Record<string, string[]>; callsSeen: Record<string, string>; archived?: Record<string, Record<string, number>>; /** Emoji used lately on this phone, newest first. */ emoji?: string[] };

const KEY = 'rv-chats.prefs';
let backend: PrefsBackend | null = null;
let state: Prefs = { pinned: {}, callsSeen: {} };
let loaded = false;
let loading: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version += 1;
  listeners.forEach((l) => l());
};

function defaultBackend(): PrefsBackend {
  if (Platform.OS === 'web') {
    return {
      read: async () => globalThis.localStorage?.getItem(KEY) ?? null,
      write: async (json) => globalThis.localStorage?.setItem(KEY, json),
    };
  }
  // Required lazily so the pure helpers below stay importable in tests.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const file = () => new File(Paths.document, 'chat-prefs.json');
  return {
    read: async () => {
      const f = file();
      return f.exists ? f.text() : null;
    },
    write: async (json) => {
      const f = file();
      if (!f.exists) f.create();
      f.write(json);
    },
  };
}

/** Only well-formed entries survive a read (a hand-edited or half-written file is not trusted). */
export function cleanPrefs(raw: unknown): Prefs {
  const out: Prefs = { pinned: {}, callsSeen: {} };
  const seen = (raw as { callsSeen?: unknown } | null)?.callsSeen;
  if (seen && typeof seen === 'object') {
    for (const [user, at] of Object.entries(seen as Record<string, unknown>)) {
      if (typeof at === 'string' && !Number.isNaN(Date.parse(at))) out.callsSeen[user] = at;
    }
  }
  const archived = (raw as { archived?: unknown } | null)?.archived;
  if (archived && typeof archived === 'object') {
    for (const [user, chats] of Object.entries(archived as Record<string, unknown>)) {
      if (!chats || typeof chats !== 'object') continue;
      const clean: Record<string, number> = {};
      for (const [id, seq] of Object.entries(chats as Record<string, unknown>)) {
        if (id && typeof seq === 'number' && Number.isFinite(seq) && seq >= 0) clean[id] = seq;
      }
      if (Object.keys(clean).length) (out.archived ??= {})[user] = clean;
    }
  }
  const emoji = (raw as { emoji?: unknown } | null)?.emoji;
  if (Array.isArray(emoji)) {
    const clean = emoji.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 32).slice(0, 24);
    if (clean.length) out.emoji = clean;
  }
  const pinned = (raw as { pinned?: unknown } | null)?.pinned;
  if (!pinned || typeof pinned !== 'object') return out;
  for (const [user, ids] of Object.entries(pinned as Record<string, unknown>)) {
    if (!Array.isArray(ids)) continue;
    const clean = [...new Set(ids.filter((x): x is string => typeof x === 'string' && x.length > 0))].slice(0, MAX_PINNED);
    if (clean.length) out.pinned[user] = clean;
  }
  return out;
}

export function loadPrefs(): Promise<void> {
  if (loaded) return Promise.resolve();
  loading ??= (async () => {
    try {
      backend ??= defaultBackend();
      const raw = await backend.read();
      state = cleanPrefs(raw ? JSON.parse(raw) : null);
    } catch {
      state = { pinned: {}, callsSeen: {} };
    }
    loaded = true;
    emit();
  })();
  return loading;
}

function save() {
  try {
    backend ??= defaultBackend();
    // callsSeen only when there is one (keeps the file as it was for pin-only users).
    const out = Object.keys(state.callsSeen).length || state.archived || state.emoji ? state : { pinned: state.pinned };
    void backend.write(JSON.stringify(out)).catch(() => {});
  } catch {
    // Kept in memory for this session.
  }
}

export function pinnedFor(userId: string): string[] {
  return state.pinned[userId] ?? [];
}

export type PinResult = 'pinned' | 'unpinned' | 'full';

/** Pin (newest pin on top) or unpin a chat. Refuses past MAX_PINNED, like WhatsApp. */
export function togglePin(userId: string, channelId: string): PinResult {
  const now = pinnedFor(userId);
  if (now.includes(channelId)) {
    state = { ...state, pinned: { ...state.pinned, [userId]: now.filter((x) => x !== channelId) } };
    emit();
    save();
    return 'unpinned';
  }
  if (now.length >= MAX_PINNED) return 'full';
  state = { ...state, pinned: { ...state.pinned, [userId]: [channelId, ...now] } };
  emit();
  save();
  return 'pinned';
}

/** This person's archived chats (chat id → seq when archived). */
export function archivedFor(userId: string): Record<string, number> {
  return state.archived?.[userId] ?? {};
}

/**
 * WhatsApp-style archive, this phone only: the chat leaves the list until a
 * message newer than `seq` arrives — so nothing new can be missed.
 */
export function isArchived(c: { id: string; lastMessageSeq: number }, archived: Record<string, number>): boolean {
  const at = archived[c.id];
  return at != null && c.lastMessageSeq <= at;
}

export function setArchived(userId: string, c: { id: string; lastMessageSeq: number }, on: boolean): void {
  const mine = { ...archivedFor(userId) };
  if (on) mine[c.id] = c.lastMessageSeq;
  else delete mine[c.id];
  state = { ...state, archived: { ...(state.archived ?? {}), [userId]: mine } };
  emit();
  save();
}

/** archivedFor, re-rendering when it changes. */
export function useArchived(userId: string): Record<string, number> {
  useEffect(() => {
    void loadPrefs();
  }, []);
  useSyncExternalStore(subscribe, () => version, () => version);
  return archivedFor(userId);
}

/** When this person last opened the Calls tab (ISO), or null if never on this phone. */
export function callsSeenAt(userId: string): string | null {
  return state.callsSeen[userId] ?? null;
}

/** The Calls tab is on screen: every missed call up to `at` has been seen. Never moves backwards. */
export function markCallsSeen(userId: string, at: string): void {
  const prev = state.callsSeen[userId];
  if (!userId || Number.isNaN(Date.parse(at)) || (prev && Date.parse(prev) >= Date.parse(at))) return;
  state = { ...state, callsSeen: { ...state.callsSeen, [userId]: at } };
  emit();
  save();
}

/** Forget one account's pins and call badge (that account signed out of this phone). */
export function forgetPrefs(userId: string): void {
  if (!state.pinned[userId] && !state.callsSeen[userId] && !state.archived?.[userId]) return;
  const { [userId]: _gone, ...rest } = state.pinned;
  const { [userId]: _seen, ...restSeen } = state.callsSeen;
  const { [userId]: _arch, ...restArchived } = state.archived ?? {};
  state = { ...state, pinned: rest, callsSeen: restSeen, archived: restArchived };
  emit();
  save();
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

/** The pinned chat ids for this person, newest pin first. Re-renders on change. */
export function usePinned(userId: string): string[] {
  useEffect(() => {
    void loadPrefs();
  }, []);
  useSyncExternalStore(subscribe, () => version, () => version);
  return pinnedFor(userId);
}

/** callsSeenAt, re-rendering when it changes. */
export function useCallsSeen(userId: string): string | null {
  useEffect(() => {
    void loadPrefs();
  }, []);
  useSyncExternalStore(subscribe, () => version, () => version);
  return callsSeenAt(userId);
}

const NO_EMOJI: string[] = [];
/** Remember an emoji as just used (this phone). */
export function addRecentEmoji(emoji: string): void {
  state = { ...state, emoji: withRecent(state.emoji ?? NO_EMOJI, emoji) };
  emit();
  save();
}
export function useRecentEmoji(): string[] {
  useEffect(() => {
    void loadPrefs();
  }, []);
  useSyncExternalStore(subscribe, () => version, () => version);
  return state.emoji ?? NO_EMOJI;
}

/** Tests only. */
export function resetPrefs(b: PrefsBackend | null = null): void {
  backend = b;
  state = { pinned: {}, callsSeen: {} };
  loaded = false;
  loading = null;
  emit();
}
