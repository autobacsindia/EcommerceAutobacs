import { jest } from '@jest/globals';

/**
 * Force the worst-case interleaving of a read-then-write race, deterministically.
 *
 * A test that documents "this code is NOT concurrency-safe" by firing Promise.all and
 * asserting the race happened is flaky: on a fast or idle runner the calls can simply
 * serialise, every caller sees the previous write, and the race never shows. (That is
 * what failed release PR #991.)
 *
 * This wraps `target[method]` so each call does the real read, then waits until
 * `parties` callers have all finished reading before any of them gets its result back.
 * So every caller acts on the same pre-write snapshot — exactly the interleaving the
 * test claims is possible — on every run. Calls after the first `parties` pass straight
 * through. The production code under test is not changed; only the timing is pinned.
 *
 * Returns the jest spy; call `spy.mockRestore()` (in a finally) when done.
 */
export function holdReadsUntil(target, method, parties) {
  const real = target[method].bind(target);
  let arrived = 0;
  let release;
  const allRead = new Promise((resolve) => { release = resolve; });

  return jest.spyOn(target, method).mockImplementation(async (...args) => {
    const value = await real(...args);
    arrived += 1;
    if (arrived >= parties) release();
    await allRead;
    return value;
  });
}
