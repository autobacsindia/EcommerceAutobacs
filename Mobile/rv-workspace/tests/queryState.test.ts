/**
 * Screens keep what they loaded when a background refresh fails (weak signal,
 * a deploy) — only a first load with nothing to show is an error. Regression:
 * the Orders/Tasks lists, payment/lead/task pages swapped loaded data (and the
 * half-filled form) for a full-screen error, and Home said "Loading your day…"
 * forever when its first load failed.
 */
import { allLoaded, loaded } from '../src/lib/queryState';

const boom = new Error('offline');

describe('loaded', () => {
  test('first load in flight → loading', () => {
    expect(loaded({ data: undefined, error: null })).toEqual({ kind: 'loading' });
  });
  test('first load failed → failed, with the error', () => {
    expect(loaded({ data: undefined, error: boom })).toEqual({ kind: 'failed', error: boom });
  });
  test('loaded, then a refetch failed → still ready with the loaded data', () => {
    const data = { pages: [{ orders: [1, 2] }] };
    expect(loaded({ data, error: boom })).toEqual({ kind: 'ready', data });
  });
  test('an empty-but-loaded result is ready, not loading', () => {
    expect(loaded({ data: null, error: null })).toEqual({ kind: 'ready', data: null });
  });
});

describe('allLoaded (Home ring)', () => {
  test('all loaded → ready, even if one refetch failed since', () => {
    expect(allLoaded([{ data: 1, error: null }, { data: 2, error: boom }])).toBe('ready');
  });
  test('one first load failed → failed (never "Loading your day…" forever)', () => {
    expect(allLoaded([{ data: 1, error: null }, { data: undefined, error: boom }, { data: undefined, error: null }])).toBe('failed');
  });
  test('still fetching, nothing failed → loading', () => {
    expect(allLoaded([{ data: 1, error: null }, { data: undefined, error: null }])).toBe('loading');
  });
});
