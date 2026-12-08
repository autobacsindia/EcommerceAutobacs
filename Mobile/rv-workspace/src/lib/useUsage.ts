/**
 * The person's own shortcuts (pinned sections + how often each was opened),
 * kept on this phone only — per signed-in user, so a shared phone does not mix
 * two people. Nothing here goes to the server. Storage failing just means the
 * shortcuts start empty; it never blocks opening a section.
 */
import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { countOpen, NO_USAGE, parseUsage, togglePin, type Usage } from './sections';

// SecureStore keys allow only [A-Za-z0-9._-].
const keyFor = (userId: string) => `rv-workspace.shortcuts.${userId.replace(/[^A-Za-z0-9._-]/g, '_')}`;

async function read(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key) ?? null;
  return SecureStore.getItemAsync(key);
}
async function write(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(key, value);
  else await SecureStore.setItemAsync(key, value);
}

export function useUsage(userId: string) {
  const key = keyFor(userId);
  const [usage, setUsage] = useState<Usage>(NO_USAGE);

  useEffect(() => {
    let alive = true;
    read(key).then((raw) => { if (alive) setUsage(parseUsage(raw)); }, () => undefined);
    return () => { alive = false; };
  }, [key]);

  const change = useCallback((fn: (u: Usage) => Usage) => {
    setUsage((prev) => {
      const next = fn(prev);
      if (next !== prev) write(key, JSON.stringify(next)).catch(() => undefined);
      return next;
    });
  }, [key]);

  return {
    usage,
    opened: useCallback((id: string) => change((u) => countOpen(u, id)), [change]),
    pin: useCallback((id: string) => change((u) => togglePin(u, id)), [change]),
  };
}
