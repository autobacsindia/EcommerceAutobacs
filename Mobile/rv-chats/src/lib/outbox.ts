/**
 * Messages not sent yet: kept on the phone until the server has them, so
 * closing the app (or losing signal and the app being killed) loses nothing.
 *
 * - One JSON file in the documents folder, like drafts (no new native module).
 *   Written through a second file and then swapped in, so being killed halfway
 *   through a write cannot leave half a file.
 * - Each message belongs to the account that wrote it. Only that account ever
 *   sends or sees it, and signing out deletes that account's.
 * - It keeps its `clientId` for good: the server treats the same clientId from
 *   the same person as the same message, so sending again never makes two.
 * - A message the server REFUSED stays, with the reason, and is not sent again
 *   by itself. Neither is one older than AUTO_SEND_MS (a "come now" from last
 *   week must not go out today); both wait for "Tap to try again" or Delete.
 *
 * Every read and write is wrapped: a full or broken disk never stops sending;
 * the message then lasts until the app is closed, as before.
 */
import { Platform } from 'react-native';
import type { LocalFile, Message, OrderRef, Person, SendInput } from '../api/types';
import { currentPlace, dropKept } from './keptFiles';

export const AUTO_SEND_MS = 3 * 24 * 60 * 60 * 1000;
export const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export const TOO_OLD = 'This was written a few days ago, so it was not sent by itself.';

export type Unsent = {
  userId: string;
  channelId: string;
  input: SendInput;
  /** For showing it as a bubble until it is sent. */
  sender: Person | null;
  quote: Message['quote'];
  /** Linked orders, for the bubble's chips (their ids go in `input.orderIds`). */
  refs?: OrderRef[];
  createdAt: string;
  /** The server's reason for saying no. */
  refused?: string;
};

export type OutboxBackend = { read: () => Promise<string | null>; write: (json: string) => Promise<void> };

let backend: OutboxBackend | null = null;
const all = new Map<string, Unsent>();
let loaded = false;
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();
/** Taken out before the file was read (sent, deleted, signed out): the file must not bring them back. */
const removedEarly = new Set<string>();
const clearedEarly = new Set<string>();

function defaultBackend(): OutboxBackend {
  if (Platform.OS === 'web') {
    const KEY = 'rv-chats-outbox';
    return {
      read: async () => globalThis.localStorage?.getItem(KEY) ?? null,
      write: async (json) => globalThis.localStorage?.setItem(KEY, json),
    };
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  return {
    read: async () => {
      const f = new File(Paths.document, 'chat-outbox.json');
      return f.exists ? f.text() : null;
    },
    write: async (json) => {
      const next = new File(Paths.document, 'chat-outbox.next.json');
      next.create({ overwrite: true });
      await next.write(json);
      await next.move(new File(Paths.document, 'chat-outbox.json'), { overwrite: true });
    },
  };
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** Only well-formed, not too old messages survive a read. */
export function cleanOutbox(raw: unknown, now: number): Unsent[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Partial<Unsent>[]).flatMap((u) => {
    const i = u?.input;
    if (!u || !i || !isStr(u.userId) || !isStr(u.channelId) || !isStr(i.clientId) || typeof i.text !== 'string' || !isStr(u.createdAt)) return [];
    if (!(now - Date.parse(u.createdAt) <= KEEP_MS)) return [];
    const files = (Array.isArray(i.files) ? i.files : []).filter((f) => f && isStr(f.uri) && isStr(f.name) && isStr(f.mime));
    if (!i.text.trim() && !files.length) return [];
    return [{
      userId: u.userId,
      channelId: u.channelId,
      input: {
        text: i.text,
        clientId: i.clientId,
        mentions: Array.isArray(i.mentions) ? i.mentions.filter(isStr) : [],
        ...(Array.isArray(i.mentionTeams) ? { mentionTeams: i.mentionTeams.filter(isStr) } : {}),
        ...(i.mentionAll === true ? { mentionAll: true } : {}),
        ...(Array.isArray(i.orderIds) ? { orderIds: i.orderIds.filter(isStr) } : {}),
        threadRoot: isStr(i.threadRoot) ? i.threadRoot : null,
        quoteId: isStr(i.quoteId) ? i.quoteId : null,
        files,
      },
      sender: u.sender?.id === u.userId ? u.sender : null,
      quote: u.quote ?? null,
      ...(Array.isArray(u.refs) ? { refs: u.refs.filter((r) => r && isStr(r.id) && isStr(r.code)) } : {}),
      createdAt: u.createdAt,
      ...(isStr(u.refused) ? { refused: u.refused } : {}),
    }];
  });
}

/** Read the file once (later calls wait for the same read). */
export function loadOutbox(now = Date.now()): Promise<void> {
  if (loaded) return Promise.resolve();
  loading ??= (async () => {
    let saved: Unsent[] = [];
    try {
      backend ??= defaultBackend();
      const raw = await backend.read();
      saved = cleanOutbox(raw ? JSON.parse(raw) : null, now);
    } catch {
      /* unreadable: start empty */
    }
    // Saved ones first (they were written first), then anything sent since the app opened.
    const newer = [...all.entries()];
    all.clear();
    for (const u of saved) {
      if (removedEarly.has(u.input.clientId) || clearedEarly.has(u.userId)) dropKept(u.input.files ?? []);
      else all.set(u.input.clientId, { ...u, input: { ...u.input, files: (u.input.files ?? []).map(currentPlace) } });
    }
    for (const [id, u] of newer) all.set(id, u);
    removedEarly.clear();
    clearedEarly.clear();
    loaded = true;
  })();
  return loading;
}

/** Write what is held now; writes go one after another, so an older one never lands last. */
function save(): Promise<void> {
  writing = writing.then(async () => {
    await loadOutbox(); // never write over a file that has not been read
    try {
      backend ??= defaultBackend();
      await backend.write(JSON.stringify([...all.values()]));
    } catch {
      /* full or broken disk: the copy in memory lasts until the app closes */
    }
  });
  return writing;
}

export const getUnsent = (clientId: string): Unsent | undefined => all.get(clientId);

/** One account's unsent messages, in the order they were written. */
export const unsentOf = (userId: string): Unsent[] => [...all.values()].filter((u) => u.userId === userId);

/** …in one chat, or one thread of it. */
export const unsentIn = (userId: string, channelId: string, threadRoot: string | null): Unsent[] =>
  unsentOf(userId).filter((u) => u.channelId === channelId && (u.input.threadRoot ?? null) === threadRoot);

export function addUnsent(u: Unsent): Promise<void> {
  all.set(u.input.clientId, u);
  return save();
}

/** Sent, or deleted by the person: forget it and its files. */
export function removeUnsent(clientId: string): Promise<void> {
  const u = all.get(clientId);
  if (!loaded) removedEarly.add(clientId);
  if (!u) return Promise.resolve();
  all.delete(clientId);
  dropKept(u.input.files ?? []);
  return save();
}

/** The server said no (a reason), or the person wants to try again (null). */
export function setRefused(clientId: string, reason: string | null): Promise<void> {
  const u = all.get(clientId);
  if (!u || (u.refused ?? null) === reason) return Promise.resolve();
  const { refused: _was, ...rest } = u;
  all.set(clientId, reason ? { ...rest, refused: reason } : rest);
  return save();
}

/** Its files now have lasting copies. False = the message is gone meanwhile (the caller drops the copies). */
export function setUnsentFiles(clientId: string, files: LocalFile[]): boolean {
  const u = all.get(clientId);
  if (!u) return false;
  all.set(clientId, { ...u, input: { ...u.input, files } });
  void save();
  return true;
}

/** Signing out: this account's unsent messages go, with their files. */
export function clearOutbox(userId: string): Promise<void> {
  if (!loaded) clearedEarly.add(userId);
  for (const u of unsentOf(userId)) {
    all.delete(u.input.clientId);
    dropKept(u.input.files ?? []);
  }
  return save();
}

/** Local files unsent messages still need (Clear cache keeps them). */
export const unsentFileUris = (): string[] => [...all.values()].flatMap((u) => (u.input.files ?? []).map((f) => f.uri));

/** For the "Sign out?" question: what would be lost, or ''. */
export function unsentWarning(userId: string): string {
  const n = unsentOf(userId).length;
  return n ? `${n === 1 ? 'One message has' : `${n} messages have`} not been sent yet and will be deleted. ` : '';
}

/** May it go out without anyone tapping? */
export const sendsByItself = (u: Unsent, now = Date.now()): boolean => !u.refused && now - Date.parse(u.createdAt) <= AUTO_SEND_MS;

/** The bubble for a message that is not on the server yet. */
export function unsentMessage(u: Unsent, pending: 'sending' | 'failed', now = Date.now()): Message {
  const { input } = u;
  const reason = pending === 'failed' ? u.refused ?? (sendsByItself(u, now) ? undefined : TOO_OLD) : undefined;
  return {
    id: `local-${input.clientId}`, channelId: u.channelId, seq: 0, kind: 'user', text: input.text, deleted: false,
    // Mine even when the staff list has not loaded: the bubble's side goes by the sender's id.
    sender: u.sender ?? { id: u.userId, name: '', role: 'staff', team: null, teamLabel: null, isHead: false, avatarUrl: '' },
    clientId: input.clientId,
    // The photo itself shows while it is being sent, from this phone's own copy.
    attachments: (input.files ?? []).map((f) => ({ url: f.uri, kind: f.mime.startsWith('image/') ? 'image' : 'file', name: f.name, mime: f.mime, size: f.size ?? 0 })),
    mentions: input.mentions ?? [], mentionTeams: input.mentionTeams ?? [], mentionAll: !!input.mentionAll, refs: u.refs ?? [], quote: u.quote, forwarded: null, reactions: [], pinned: null,
    createdAt: u.createdAt, edited: false, editableUntil: null, threadRoot: input.threadRoot ?? null, activitySeq: null, replyCount: 0, lastReply: null,
    pending, ...(reason ? { failReason: reason } : {}),
  };
}

/** For tests. */
export function resetOutbox(b: OutboxBackend | null = null): void {
  backend = b;
  all.clear();
  loaded = false;
  loading = null;
  writing = Promise.resolve();
  removedEarly.clear();
  clearedEarly.clear();
}
