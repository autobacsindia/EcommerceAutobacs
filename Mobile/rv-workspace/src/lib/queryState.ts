/**
 * What a screen should show for a React Query result. The rule: once data has
 * loaded, KEEP SHOWING IT — a background refetch that fails (weak signal, a
 * deploy) must not swap a loaded list, or a half-filled form, for a full-screen
 * error. Only a first load with nothing to show is "failed".
 *
 * `loaded()` returns a union that narrows, so after
 *   const v = loaded(q); if (v.kind !== 'ready') return …;
 * `v.data` is typed as loaded.
 */
export type QueryLike<T> = { data: T | undefined; error: unknown };

export type Loaded<T> =
  | { kind: 'loading' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ready'; data: T };

export function loaded<T>(q: QueryLike<T>): Loaded<T> {
  if (q.data !== undefined) return { kind: 'ready', data: q.data };
  if (q.error) return { kind: 'failed', error: q.error };
  return { kind: 'loading' };
}

/**
 * Several queries shown together (Home's "today" ring): ready when all have
 * data, failed as soon as any first load failed (so it never says "Loading…"
 * forever), otherwise loading.
 */
export function allLoaded(qs: QueryLike<unknown>[]): 'loading' | 'failed' | 'ready' {
  if (qs.every((q) => q.data !== undefined)) return 'ready';
  if (qs.some((q) => q.data === undefined && q.error)) return 'failed';
  return 'loading';
}
