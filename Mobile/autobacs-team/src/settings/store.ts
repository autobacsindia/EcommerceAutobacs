/**
 * Settings saved on the phone (a JSON file, like the punch queue), so they
 * survive restarts. Read once and cached; screens subscribe with
 * useSettings(). The background work-site task (no React) calls load().
 */
import type { JsonStore } from '../punch/queue';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from './model';

export const SETTINGS_KEY = 'settings.v1';

export function createSettingsStore(store: JsonStore) {
  let cache: Settings | null = null;
  let loading: Promise<Settings> | null = null;
  const listeners = new Set<() => void>();

  const set = (s: Settings) => {
    cache = s;
    listeners.forEach((l) => l());
  };

  const api = {
    /** The saved settings (defaults if none, or if the file is broken). */
    load(): Promise<Settings> {
      if (cache) return Promise.resolve(cache);
      loading ??= store
        .read<unknown>(SETTINGS_KEY)
        .catch(() => null)
        .then((raw) => {
          // A save that finished while we were reading wins.
          if (!cache) set(parseSettings(raw));
          return cache!;
        });
      return loading;
    },
    /** The current settings, without waiting (defaults until load() finished). */
    get: (): Settings => cache ?? DEFAULT_SETTINGS,
    /** Change some settings and save them. The screen updates at once; the file is written after. */
    async update(patch: Partial<Settings>): Promise<Settings> {
      const next = parseSettings({ ...(cache ?? (await api.load())), ...patch });
      set(next);
      await store.write(SETTINGS_KEY, next);
      return next;
    },
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return api;
}

export type SettingsStore = ReturnType<typeof createSettingsStore>;
