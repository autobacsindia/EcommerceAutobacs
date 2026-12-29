/**
 * Feature switches for this app — the Developer head turns features on or off from
 * the staff panel (/team/features) with no app update.
 *
 *   const on = useFeature('sprocket');
 *
 * How a change reaches the phone:
 *   - asked when the app starts, every 60 s while it is open, and again each time the
 *     app comes back to the foreground — so seconds to a minute, not instant;
 *   - the last answer is remembered on the phone, so the next start uses it at once;
 *   - never asked yet, or the server unreachable → the feature counts as ON (or the
 *     caller's `fallback`). A switch outage never hides a working feature.
 *
 * Keys must match Back-end/server/config/featureFlags.js.
 */
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { http } from './api/client';
import { colors } from './theme';
import { Text } from './ui/selectable';

export const FEATURE_APP = 'rv-workspace';
export const featureQueryKey = ['features', FEATURE_APP] as const;
const STORE_KEY = `ff.${FEATURE_APP}`;
const POLL_MS = 60_000;

export type FeatureFlags = Record<string, boolean>;
type Answer = { flags?: FeatureFlags; degraded?: boolean };

// ── remembered answer (one per app, shared by every screen) ─────────────────────
let remembered: FeatureFlags | undefined;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function loadRemembered(): Promise<void> {
  loading ??= (async () => {
    try {
      const raw = await SecureStore.getItemAsync(STORE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (!remembered && parsed && typeof parsed === 'object') { remembered = parsed as FeatureFlags; notify(); }
    } catch { /* nothing stored, or unreadable: features count as on */ }
  })();
  return loading;
}

function remember(flags: FeatureFlags) {
  remembered = flags;
  notify();
  SecureStore.setItemAsync(STORE_KEY, JSON.stringify(flags)).catch(() => { /* next start asks again */ });
}

/** The server's answer, or undefined when it could not be read. Never throws. */
export async function fetchFeatureFlags(): Promise<FeatureFlags | null> {
  try {
    const res = await http.get<Answer>(`/features/${FEATURE_APP}`);
    if (!res?.flags || typeof res.flags !== 'object') return null;
    // `degraded` = the server's database was down and it sent the coded defaults: use, don't remember.
    if (!res.degraded) remember(res.flags);
    return res.flags;
  } catch {
    return null;
  }
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Every switch of this app; undefined until something is known. */
export function useFeatureFlags(): FeatureFlags | undefined {
  const qc = useQueryClient();
  useEffect(() => { void loadRemembered(); }, []);
  useEffect(() => {
    // Back to the foreground → ask now, not at the next poll.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void qc.invalidateQueries({ queryKey: featureQueryKey });
    });
    return () => sub.remove();
  }, [qc]);
  const stored = useSyncExternalStore(subscribe, () => remembered, () => remembered);
  const query = useQuery({
    queryKey: featureQueryKey,
    queryFn: fetchFeatureFlags,
    staleTime: 30_000,
    refetchInterval: POLL_MS,
    retry: 1,
  });
  return query.data ?? stored;
}

/** Is this feature on? Unknown (never asked, server down, unknown key) → `fallback`. */
export function useFeature(key: string, fallback = true): boolean {
  const value = useFeatureFlags()?.[key];
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * The last remembered answer for one switch, without asking the server: for code that
 * also runs signed out (the session). The screens above keep it fresh. Unknown → on.
 */
export function useRememberedFeature(key: string): boolean {
  useEffect(() => { void loadRemembered(); }, []);
  return useSyncExternalStore(subscribe, () => remembered, () => remembered)?.[key] !== false;
}

/** What a screen shows while its feature is switched off. */
export function FeatureOff({ name }: { name?: string }) {
  return (
    <View style={styles.wrap} accessibilityRole="summary">
      <Text style={[styles.title, { color: colors.ink }]}>{name ? `${name} is` : 'This is'} temporarily unavailable</Text>
      <Text style={[styles.text, { color: colors.muted }]}>It will be back soon. Please check again later.</Text>
    </View>
  );
}

/** Wrap a screen: its content when the feature is on, the notice when it is off. */
export function FeatureScreen({ feature, name, fallback = true, children }: { feature: string; name?: string; fallback?: boolean; children: ReactNode }) {
  return useFeature(feature, fallback) ? <>{children}</> : <FeatureOff name={name} />;
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  title: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  text: { marginTop: 8, fontSize: 14, textAlign: 'center' },
});

/** Tests only. */
export function _resetFeatureFlags() { remembered = undefined; loading = null; listeners.clear(); }
