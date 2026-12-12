/**
 * The settings store, independent of where it saves. ./index wires it to the
 * phone's storage; tests give it an in-memory one.
 *
 * Reads are synchronous on purpose: colours and text size must be known before
 * the first screen's styles are built (see src/theme.ts).
 */
import { normalizeSettings, parseSettings, serializeSettings, SETTINGS_KEY, type Settings } from './rules';

export interface SyncStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface SettingsStore {
  get(): Settings;
  update(patch: Partial<Settings>): Settings;
  subscribe(listener: () => void): () => void;
  /** True when the last save failed; the change still applies for this run. */
  lastSaveFailed(): boolean;
}

export function createSettingsStore(storage: SyncStorage): SettingsStore {
  let current: Settings;
  try {
    current = parseSettings(storage.get(SETTINGS_KEY));
  } catch {
    current = parseSettings(null);
  }
  let saveFailed = false;
  const listeners = new Set<() => void>();

  return {
    get: () => current,
    update(patch) {
      const next = normalizeSettings({ ...current, ...patch });
      if (serializeSettings(next) === serializeSettings(current)) return current;
      current = next;
      try {
        storage.set(SETTINGS_KEY, serializeSettings(next));
        saveFailed = false;
      } catch {
        // Keep the choice for this run; the next change tries to save again.
        saveFailed = true;
      }
      listeners.forEach((l) => l());
      return current;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    lastSaveFailed: () => saveFailed,
  };
}

/** For tests and for web: a plain key/value map. */
export function memoryStorage(seed: Record<string, string> = {}): SyncStorage & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    get: (k) => (k in data ? data[k] : null),
    set: (k, v) => {
      data[k] = v;
    },
  };
}
