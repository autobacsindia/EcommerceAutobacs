'use client';

import { useContext, useEffect, useSyncExternalStore } from 'react';
import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { featureKeys } from '@/hooks/queries/keys';

/**
 * Feature switches, read by the app that shows the feature.
 *
 *   const sprocketOn = useFeature('team-panel', 'sprocket');
 *
 * The Developer head flips switches at /team/features (routes/features.js). This hook:
 *   - asks the server once, then every 60 s while the tab is open, and again when the
 *     tab comes back into view; the staff panel also refetches at once on the live
 *     `features` event (FeatureLiveSync);
 *   - keeps the last answer in localStorage, so the next visit starts from it;
 *   - when the server cannot be reached and nothing was ever stored, uses `fallback`
 *     (on, unless the caller says otherwise) — a switch outage never hides a working
 *     feature or locks staff out.
 */

export type FeatureApp =
  | 'storefront' | 'team-panel' | 'customer-app' | 'rv-team' | 'rv-workspace' | 'rv-chats' | 'partner-app';

type FlagsResponse = { flags: Record<string, boolean>; version: number };

const POLL_MS = 60_000;
const storageKey = (app: FeatureApp) => `ff:${app}`;

// Parsed once per distinct stored string, so the snapshot keeps one identity between renders.
const parsedCache = new Map<string, FlagsResponse | undefined>();

function readStored(app: FeatureApp): FlagsResponse | undefined {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(storageKey(app)); } catch { return undefined; }
  if (!raw) return undefined;
  if (!parsedCache.has(raw)) {
    let value: FlagsResponse | undefined;
    try {
      const parsed = JSON.parse(raw);
      value = parsed && typeof parsed === 'object' && parsed.flags ? parsed : undefined;
    } catch { value = undefined; }
    parsedCache.set(raw, value);
  }
  return parsedCache.get(raw);
}

const noSubscribe = () => () => {};

/**
 * The remembered answer. `undefined` on the server AND during hydration
 * (getServerSnapshot), so the first client render matches the server HTML; the
 * stored value takes over right after.
 */
function useStored(app: FeatureApp): FlagsResponse | undefined {
  return useSyncExternalStore(noSubscribe, () => readStored(app), () => undefined);
}

// Rendered outside a QueryClientProvider (an isolated component, a test): never fetch,
// just use what is remembered — i.e. the feature counts as on. Never created in the app.
let detachedClient: QueryClient | null = null;
const detached = () => (detachedClient ??= new QueryClient());

export function useFeatureFlags(app: FeatureApp, { enabled = true }: { enabled?: boolean } = {}) {
  const provided = useContext(QueryClientContext);
  const query = useQuery({
    queryKey: featureKeys.app(app),
    queryFn: () => apiClient.get<FlagsResponse>(`/features/${app}`, { background: true, retries: 0 }),
    enabled: enabled && !!provided,
    staleTime: 30_000,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  }, provided ?? detached());
  const stored = useStored(app);

  const data = query.data;
  useEffect(() => {
    // A `degraded` answer is the server's coded defaults (its database was down): not worth remembering.
    if (!data || (data as { degraded?: boolean }).degraded) return;
    try { window.localStorage.setItem(storageKey(app), JSON.stringify({ flags: data.flags, version: data.version })); } catch { /* private mode */ }
  }, [app, data]);

  return (data ?? stored)?.flags;
}

/** Is this feature switched on? Unknown (not loaded yet, never stored, server down) → `fallback`. */
export function useFeature(app: FeatureApp, key: string, fallback = true): boolean {
  const flags = useFeatureFlags(app);
  const value = flags?.[key];
  return typeof value === 'boolean' ? value : fallback;
}
