/**
 * The product-page heart and the Saved items list.
 *
 *  - Signed out: a short list of product ids kept ON THIS PHONE (as before).
 *  - Signed in: the account's wishlist — the same list the website's /wishlist
 *    page shows (src/api/wishlist.ts). On sign-in the phone's hearts are merged
 *    up once; what moved is removed from the phone, what could not (offline) is
 *    kept and tried again next time.
 *
 * The heart is optimistic (it is cheap and reversible, like the cart badge):
 * it flips at once and the server call follows. If the server refuses, the
 * heart flips back and the customer is told — it never pretends to be saved.
 * Nothing here touches prices, the cart or stock. Rules: ./savedRules.ts.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import { useToast } from '../ui/Toast';
import { addToWishlist, ensureWishlist, fetchWishlist, removeFromWishlist } from '../api/wishlist';
import { accountAfterMerge, addOutcome, idsToMerge, leftAfterMerge, toggleId, type AddOutcome } from './savedRules';

const KEY = 'autobacs.saved';

type Status = 'loading' | 'ready' | 'error';
type Snapshot = { ids: string[] | null; status: Status; account: boolean; error: unknown };

// ── phone copy ───────────────────────────────────────────────────────────────

let localCache: string[] | null = null;

async function loadLocal(): Promise<string[]> {
  if (localCache) return localCache;
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    localCache = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    localCache = [];
  }
  return localCache;
}

async function writeLocal(ids: string[]) {
  localCache = ids;
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify(ids));
  } catch {
    // Storage full/unavailable: the heart still works for this session.
  }
}

// ── shared state ─────────────────────────────────────────────────────────────

let snap: Snapshot = { ids: null, status: 'loading', account: false, error: null };
/** Signed-in customer id; null = signed out; undefined = not known yet (launch). */
let userId: string | null | undefined;
let listId: string | null = null;
/** Bumped on every account change, so an older load cannot overwrite a newer one. */
let generation = 0;
/** Server writes go one at a time, in tap order (add then remove must land in that order). */
let queue: Promise<void> = Promise.resolve();

const listeners = new Set<() => void>();
const failureListeners = new Set<(productId: string, saved: boolean) => void>();

function emit(next: Partial<Snapshot>) {
  snap = { ...snap, ...next };
  listeners.forEach((l) => l());
}

/** Read the right list for whoever is signed in now (and merge the phone's hearts up). */
async function sync(): Promise<void> {
  const gen = ++generation;
  if (!userId) {
    listId = null;
    const ids = await loadLocal();
    if (gen === generation) emit({ ids, status: 'ready', account: false, error: null });
    return;
  }
  emit({ status: 'loading', account: true, error: null, ids: snap.account ? snap.ids : null });
  try {
    const server = await fetchWishlist();
    if (gen !== generation) return;
    listId = server.listId;
    const local = await loadLocal();
    const toSend = idsToMerge(local, server.ids);
    let ids = server.ids;
    if (toSend.length) {
      const outcomes: Record<string, AddOutcome> = {};
      try {
        if (!listId) listId = await ensureWishlist();
        for (const id of toSend) {
          if (gen !== generation) return;
          try {
            await addToWishlist(listId, id);
            outcomes[id] = 'added';
          } catch (err) {
            outcomes[id] = addOutcome(err as { status?: number; message?: string });
          }
        }
      } catch {
        // Could not create the list (offline): everything stays on the phone for next time.
      }
      if (gen !== generation) return;
      await writeLocal(leftAfterMerge(local, outcomes));
      ids = accountAfterMerge(server.ids, toSend, outcomes);
    } else if (local.length) {
      // Everything on the phone is already in the account.
      await writeLocal([]);
    }
    emit({ ids, status: 'ready', error: null });
  } catch (err) {
    if (gen === generation) emit({ status: 'error', error: err });
  }
}

/** Called by the app state whenever the signed-in customer changes (store.tsx). */
export async function setSavedAccount(id: string | null): Promise<void> {
  if (id === userId) return;
  userId = id;
  listId = null;
  await sync();
}

/** Try again after a failed load (Saved items → Retry). */
export function reloadSaved(): Promise<void> {
  return sync();
}

function failed(productId: string, nowSaved: boolean) {
  failureListeners.forEach((l) => l(productId, nowSaved));
}

/** Flip one heart. Returns the new state at once; the server call follows. */
async function flip(productId: string): Promise<boolean> {
  if (!userId) {
    const { next, saved } = toggleId(await loadLocal(), productId);
    await writeLocal(next);
    emit({ ids: next, status: 'ready', account: false });
    return saved;
  }
  if (snap.status !== 'ready' || !snap.ids) {
    await sync();
    if (snap.status !== 'ready' || !snap.ids) {
      // The product page shows its own toast as soon as this returns; say what
      // really happened just after it, so the last word is the true one.
      setTimeout(() => failed(productId, true), 400);
      return false;
    }
  }
  const { next, saved } = toggleId(snap.ids, productId);
  emit({ ids: next });
  const gen = generation;
  queue = queue.then(async () => {
    try {
      if (saved) {
        if (!listId) listId = await ensureWishlist();
        await addToWishlist(listId, productId);
      } else if (listId) {
        await removeFromWishlist(listId, productId);
      }
    } catch (err) {
      if (saved && addOutcome(err as { status?: number; message?: string }) === 'added') return;
      if (gen !== generation || !snap.ids) return;
      // Undo just this tap, leaving any later taps alone.
      const ids = saved ? snap.ids.filter((x) => x !== productId) : snap.ids.includes(productId) ? snap.ids : [productId, ...snap.ids];
      emit({ ids });
      failed(productId, saved);
    }
  });
  return saved;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const getSnapshot = () => snap;

function useSnapshot(): Snapshot {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => {
    // First use before the app state said who is signed in: show the phone list.
    if (userId === undefined && snap.ids === null) {
      void loadLocal().then((ids) => {
        if (userId === undefined) emit({ ids, status: 'ready', account: false });
      });
    }
  }, []);
  return s;
}

/** Tell the customer when the account refused a heart (it has already flipped back). */
function useFailureToast(onlyFor?: string) {
  const toast = useToast();
  useEffect(() => {
    const l = (productId: string, wasSaving: boolean) => {
      if (onlyFor && productId !== onlyFor) return;
      toast.show({
        message: wasSaving ? 'Could not save this to your account. Please try again.' : 'Could not update your saved items. Please try again.',
        tone: 'error',
      });
    };
    failureListeners.add(l);
    return () => {
      failureListeners.delete(l);
    };
  }, [onlyFor, toast]);
}

export function useSaved(productId: string | undefined) {
  const s = useSnapshot();
  useFailureToast(productId ?? '\u0000');
  const saved = !!productId && !!s.ids?.includes(productId);

  /** Returns the new state (true = now saved). */
  const toggle = useCallback(async (): Promise<boolean> => {
    if (!productId) return false;
    return flip(productId);
  }, [productId]);

  return { saved, toggle };
}

/** Every saved product id, newest first, plus a way to drop one (Saved items screen). */
export function useSavedIds() {
  const s = useSnapshot();
  useFailureToast();

  const remove = useCallback(async (productId: string) => {
    if (snap.ids?.includes(productId)) await flip(productId);
  }, []);

  /**
   * Products that no longer exist (deleted / unpublished) are hidden. On the
   * phone they are forgotten; in the account they are only hidden here — a read
   * never deletes anything from the customer's account.
   */
  const prune = useCallback(async (gone: string[]) => {
    if (!gone.length || !snap.ids) return;
    const ids = snap.ids.filter((x) => !gone.includes(x));
    if (!snap.account) await writeLocal(ids);
    emit({ ids });
  }, []);

  return {
    ids: s.ids,
    /** Signed in: the list is the account's (shared with the website). */
    account: s.account,
    /** The account list could not be loaded (and there is nothing to show). */
    error: s.status === 'error' && !s.ids ? s.error : null,
    retry: reloadSaved,
    remove,
    prune,
  };
}
