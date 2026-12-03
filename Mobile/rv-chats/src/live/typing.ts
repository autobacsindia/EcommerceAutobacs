/**
 * "Priya is typing…" — kept outside React Query: it is per-second noise, not data.
 * Each entry expires on its own after a few seconds (the server re-announces
 * while the person keeps typing).
 */
import { useEffect, useState } from 'react';

const TTL_MS = 6000;
type Entry = { name: string; until: number };
const byChat = new Map<string, Map<string, Entry>>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const keyOf = (channelId: string, threadRoot: string | null) => `${channelId}:${threadRoot ?? ''}`;

export function noteTyping(channelId: string, threadRoot: string | null, userId: string, name: string): void {
  const k = keyOf(channelId, threadRoot);
  const m = byChat.get(k) ?? new Map<string, Entry>();
  m.set(userId, { name, until: Date.now() + TTL_MS });
  byChat.set(k, m);
  emit();
  setTimeout(emit, TTL_MS + 50);
}

/** A message from them ends their typing at once. */
export function clearTyping(channelId: string, userId: string): void {
  let changed = false;
  for (const [k, m] of byChat) if (k.startsWith(`${channelId}:`) && m.delete(userId)) changed = true;
  if (changed) emit();
}

export function typingNames(channelId: string, threadRoot: string | null, now = Date.now()): string[] {
  const m = byChat.get(keyOf(channelId, threadRoot));
  return m ? [...m.values()].filter((e) => e.until > now).map((e) => e.name.split(/\s+/)[0]) : [];
}

export function useTyping(channelId: string, threadRoot: string | null): string[] {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return typingNames(channelId, threadRoot);
}

export function typingLine(names: string[]): string {
  if (!names.length) return '';
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return 'Several people are typing…';
}

/** Re-render whenever anyone's typing changes anywhere (the chats list's "typing…" previews). */
export function useTypingAnywhere(): void {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
}
