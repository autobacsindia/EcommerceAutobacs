/**
 * What the Edit product screen shows. Pure, so tests/editGate.test.ts covers it.
 *
 * The editor starts from the server's latest copy (fresh `rev`), fetched once
 * when the screen opens. After that it must stay mounted: a background refetch
 * (back online, a save writing the new `rev` into the cache) must never swap it
 * for a spinner or re-mount it — either would throw away typed fields and
 * photos still uploading.
 */
export type EditGate = 'loading' | 'error' | 'editor';

export function editGate(q: { hasData: boolean; isError: boolean; isFetchedAfterMount: boolean }, started: boolean): EditGate {
  if (started) return 'editor';
  if (q.isFetchedAfterMount && q.hasData) return 'editor';
  if (q.isError) return 'error';
  return 'loading';
}
