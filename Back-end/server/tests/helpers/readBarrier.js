import { jest } from '@jest/globals';

/**
 * Force the worst-case interleaving of a read-then-write race, deterministically.
 *
 * A test that documents "this code is NOT concurrency-safe" by firing Promise.all and
 * asserting the race happened is flaky: on a fast or idle runner the calls can simply
 * serialise, every caller sees the previous write, and the race never shows. (That is
 * what failed release PR #991.)
 *
 * This wraps `target[method]` so each of the first `parties` calls does the real read,
 * then waits until all `parties` callers have finished reading before any of them gets
 * its result back. So every caller acts on the same pre-write snapshot — exactly the
 * interleaving the test claims is possible — on every run. Later calls go straight to
 * the real method and get its own return value untouched (a chainable query stays
 * chainable). The production code under test is not changed; only the timing is pinned.
 *
 * Returns the jest spy; call `spy.mockRestore()` (in a finally) when done.
 */
export function holdReadsUntil(target, method, parties) {
  const real = target[method].bind(target);
  let entered = 0;
  let arrived = 0;
  let release;
  const allRead = new Promise((resolve) => { release = resolve; });

  return jest.spyOn(target, method).mockImplementation((...args) => {
    if (entered >= parties) return real(...args);
    entered += 1;
    return (async () => {
      const value = await real(...args);
      arrived += 1;
      if (arrived >= parties) release();
      await allRead;
      return value;
    })();
  });
}
