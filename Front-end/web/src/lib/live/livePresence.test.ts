/**
 * The live-count engine: when it speaks, when it falls silent, what it shows.
 */
import { startLivePresence, IDLE_MS, STALE_MS, TOKEN_KEY } from './livePresence';
import { apiOrigin } from './apiOrigin';
import { viewProduct, viewingProduct } from './liveCounts';
import { renderHook, act } from '@testing-library/react';
import { useLiveProductCount, useLiveSiteCount } from './liveCounts';

type Answer = Record<string, unknown>;
let answer: Answer | 'fail';
const beats: Array<{ url: string; body: { t?: string; p?: string; left?: string }; init: RequestInit }> = [];
const leaves: Array<{ url: string; body: { t?: string; p?: string } }> = [];
let visibility: DocumentVisibilityState;
let stop: () => void;

const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const setVisible = async (v: DocumentVisibilityState) => {
  visibility = v;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
};
const begin = async () => { stop = startLivePresence(); await pass(10); };

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Math, 'random').mockReturnValue(0.5); // no jitter: beats at exactly 20 s
  localStorage.clear();
  beats.length = 0;
  leaves.length = 0;
  visibility = 'visible';
  answer = { on: true, site: 7, product: null, every: 20 };
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (url: string, body: string) => { leaves.push({ url, body: JSON.parse(body) }); return true; },
  });
  global.fetch = jest.fn(async (url: string, init: RequestInit) => {
    beats.push({ url, body: JSON.parse(init.body as string), init });
    if (answer === 'fail') throw new Error('offline');
    return { ok: true, json: async () => answer } as Response;
  }) as unknown as typeof fetch;
});
afterEach(() => { stop?.(); jest.restoreAllMocks(); jest.useRealTimers(); });

test('one beat every 20 s, straight to the API host, without cookies', async () => {
  await begin();
  expect(beats).toHaveLength(1);
  expect(beats[0].url).toBe(`${apiOrigin()}/api/v1/presence/beat`);
  expect(beats[0].init.credentials).toBe('omit');
  expect((beats[0].init.headers as Record<string, string>)['Content-Type']).toBe('text/plain');
  await pass(60_000);
  expect(beats).toHaveLength(4);
});

test('the id the server gives is kept and shared through localStorage', async () => {
  answer = { on: true, token: 'id.one.sig', site: 1, product: null };
  await begin();
  expect(beats[0].body.t).toBeUndefined();
  expect(localStorage.getItem(TOKEN_KEY)).toBe('id.one.sig');
  await pass(20_000);
  expect(beats[1].body.t).toBe('id.one.sig');
});

test('a hidden tab says goodbye once and stays silent; coming back starts at once', async () => {
  localStorage.setItem(TOKEN_KEY, 'me');
  await begin();
  await setVisible('hidden');
  window.dispatchEvent(new Event('pagehide'));
  expect(leaves).toEqual([{ url: `${apiOrigin()}/api/v1/presence/leave`, body: { t: 'me' } }]);
  await pass(120_000);
  expect(beats).toHaveLength(1);
  await setVisible('visible');
  await pass(400);
  expect(beats).toHaveLength(2);
});

test('an untouched tab stops counting after 10 minutes and resumes on the next touch', async () => {
  await begin();
  await pass(IDLE_MS + 30_000);
  const silentAt = beats.length;
  expect(leaves).toHaveLength(1);
  await pass(120_000);
  expect(beats).toHaveLength(silentAt);
  await act(async () => { window.dispatchEvent(new Event('scroll')); });
  await pass(400);
  expect(beats).toHaveLength(silentAt + 1);
});

test('moving between products: one beat, naming the new product and the one left', async () => {
  const offA = viewProduct('A');
  await begin();
  expect(beats[0].body.p).toBe('A');
  await pass(5_000);
  const offB = viewProduct('B');
  offA(); // React unmounts the old page after the new one took over
  expect(viewingProduct()).toBe('B');
  await pass(400);
  expect(beats).toHaveLength(2);
  expect(beats[1].body).toMatchObject({ p: 'B', left: 'A' });
  await pass(20_000);
  expect(beats[2].body.left).toBeUndefined();
  offB();
  await pass(3_000);
  expect(beats.at(-1)!.body).toEqual({ left: 'B' });
});

test('flicking through products quickly does not send a beat for each', async () => {
  await begin();
  for (const id of ['A', 'B', 'C', 'D', 'E']) { viewProduct(id); await pass(200); }
  await pass(3_000);
  expect(beats).toHaveLength(2);
  expect(beats[1].body.p).toBe('E');
  viewProduct('E')();
});

test('a product count is shown only for the product it belongs to', async () => {
  answer = { on: true, site: 7, product: 3 };
  const off = viewProduct('A');
  const a = renderHook(() => useLiveProductCount('A'));
  const b = renderHook(() => useLiveProductCount('B'));
  await begin();
  expect(a.result.current).toBe(3);
  expect(b.result.current).toBeNull();
  off();
});

test('failures: the number goes once it is too old, retries slow down, then it recovers', async () => {
  const site = renderHook(() => useLiveSiteCount());
  await begin();
  expect(site.result.current).toBe(7);
  answer = 'fail';
  await pass(20_000);
  expect(site.result.current).toBe(7); // one blip is not worth a flicker
  await pass(STALE_MS);
  expect(site.result.current).toBeNull();
  const before = beats.length;
  await pass(60_000);
  expect(beats.length - before).toBeLessThanOrEqual(1);
  answer = { on: true, site: 9, product: null };
  await pass(160_000);
  expect(site.result.current).toBe(9);
});

test('switched off on the server: nothing shown, asks only once a minute', async () => {
  const site = renderHook(() => useLiveSiteCount());
  answer = { on: false };
  await begin();
  expect(site.result.current).toBeNull();
  await pass(59_000);
  expect(beats).toHaveLength(1);
  answer = { on: true, site: 6, product: null };
  await pass(2_000);
  expect(site.result.current).toBe(6);
});

test('stop() leaves, clears the number and never beats again', async () => {
  const site = renderHook(() => useLiveSiteCount());
  await begin();
  act(() => stop());
  expect(leaves).toHaveLength(1);
  expect(site.result.current).toBeNull();
  await pass(60_000);
  expect(beats).toHaveLength(1);
});

test('works with storage blocked: this tab keeps its own id', async () => {
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  answer = { on: true, token: 'mem', site: 1, product: null };
  await begin();
  await pass(20_000);
  expect(beats[1].body.t).toBe('mem');
});
