/**
 * Recently viewed products, kept ON THIS PHONE as a short list of ids (like the
 * website's localStorage list). Only ids are stored: names, photos and prices are
 * always read live from /products/batch, so nothing stale is ever shown as a price.
 */
import { useCallback, useEffect, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { parseRecent, pushRecent } from './productRules';

const KEY = 'autobacs.recentlyViewed';

let cache: string[] | null = null;
const listeners = new Set<(ids: string[]) => void>();

async function load(): Promise<string[]> {
  if (cache) return cache;
  try {
    cache = parseRecent(await SecureStore.getItemAsync(KEY));
  } catch {
    cache = [];
  }
  return cache;
}

async function write(ids: string[]) {
  cache = ids;
  listeners.forEach((l) => l(ids));
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify(ids));
  } catch {
    // Storage unavailable: the list still works for this session.
  }
}

/** Put a product at the front of the list. */
export async function recordView(productId: string): Promise<void> {
  const current = await load();
  const next = pushRecent(current, productId);
  if (next.join() !== current.join()) await write(next);
}

/** Drop ids the server no longer has (deleted or unpublished). */
export async function forgetViews(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const current = await load();
  const gone = new Set(ids);
  await write(current.filter((x) => !gone.has(x)));
}

/** The stored ids, newest first, and whether they have been read yet. */
export function useRecentlyViewed(): { ids: string[]; ready: boolean } {
  const [ids, setIds] = useState<string[]>(cache ?? []);
  const [ready, setReady] = useState(cache !== null);
  const update = useCallback((v: string[]) => setIds(v), []);

  useEffect(() => {
    let live = true;
    load().then((v) => {
      if (!live) return;
      setIds(v);
      setReady(true);
    });
    listeners.add(update);
    return () => {
      live = false;
      listeners.delete(update);
    };
  }, [update]);

  return { ids, ready };
}
