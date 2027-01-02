/**
 * Customer behaviour, the browser side: what is noted, what is sent, and what is saved.
 */
import { webcrypto } from 'crypto';
import { capture, trackViewItemList } from '@/lib/analytics';
import { reportClientError, resetClientErrorReporter } from '@/lib/reportClientError';
import apiClient from '@/lib/api';
import { CHOICE_KEY, mayRemember, resetChoice, setAsking, setVisitChoice } from './choice';
import { dropNotes, loginFailCode, note, resetNotes } from './notes';
import { startRecorder, type Recorder } from './recorder';
import { visitSource } from './source';
import { currentVisit, IDLE_MS, resetVisit, VISIT_KEY } from './visitIds';

jest.mock('@/lib/api', () => ({ __esModule: true, default: { post: jest.fn() } }));

const post = apiClient.post as jest.Mock;
const fetchMock = jest.fn();
const beacon = jest.fn();
let recorder: Recorder | null = null;

const batches = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/visits/batch')).map(([, o]) => JSON.parse(o.body));
const send = () => jest.advanceTimersByTimeAsync(5_000);
const start = (user: string | null = null) => { recorder = startRecorder(user); };

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: beacon });
});
beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  resetNotes(); resetChoice(); resetVisit(); resetClientErrorReporter();
  post.mockReset().mockResolvedValue({ linked: true });
  beacon.mockReset().mockReturnValue(true);
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 204 });
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => { recorder?.stop(); recorder = null; jest.useRealTimers(); });

describe('what is noted', () => {
  it('uses the shop\'s existing tracking points, ids and codes only', async () => {
    capture('product_view', { product_id: 'p1', product_name: 'Wheel', price: 9 });
    capture('payment_failed', { order_id: 'o1', error_reason: 'payment_timeout', value: 500 });
    capture('something_else', { a: 1 });
    start();
    await send();
    expect(batches()[0].e.map(({ ago, ...e }: { ago: number }) => e)).toEqual([
      { k: 'product', n0: 0, id: 'p1' },
      { k: 'pay_fail', n0: 1, o: 'o1', r: 'payment_timeout' },
    ]);
  });

  it('a search is what was typed, not a brand or category list', async () => {
    trackViewItemList({ listType: 'search', listName: 'Bosch', itemCount: 4 });
    trackViewItemList({ listType: 'search', listName: 'x', searched: 'seat cover 9876543210', itemCount: 0 });
    start();
    await send();
    expect(batches()[0].e).toMatchObject([{ k: 'search', q: 'seat cover [number]', n: 0 }]);
    expect(batches()[0].e).toHaveLength(1);
  });

  it('checkout errors with their status; a declined payment is not noted twice', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    reportClientError({ feature: 'checkout', step: 'place-order', message: 'Sold out', context: { httpStatus: 409 } });
    reportClientError({ feature: 'payment', step: 'payment-failed', message: 'Declined' });
    reportClientError({ feature: 'script', message: 'x' });
    start();
    await send();
    expect(batches()[0].e).toMatchObject([{ k: 'error', f: 'checkout', r: 'place-order.409' }]);
  });

  it('private links and query strings never leave', async () => {
    start();
    note('page', { p: '/rate/secret-value' });
    note('page', { p: '/products/search?q=me@x.in' });
    await send();
    expect(batches()[0].e.map((e: { p: string }) => e.p)).toEqual(['/rate', '/products/search']);
  });

  it('login failures become a reason, never the message', () => {
    expect([{ status: 401 }, { status: 429 }, { status: 503 }, { status: 400 }, new Error('x')].map(loginFailCode))
      .toEqual(['wrong_details', 'too_many_tries', 'server_503', 'refused_400', 'network']);
  });

  it('switched off: nothing is kept or sent', async () => {
    note('page', { p: '/' });
    dropNotes();
    note('page', { p: '/cart' });
    expect(fetchMock).not.toHaveBeenCalled();
    start();
    await send();
    expect(batches()).toEqual([]);
  });
});

describe('sending', () => {
  it('a failed batch goes again with the same numbers, so the server can drop repeats', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    start();
    note('page', { p: '/' });
    await send();
    await jest.advanceTimersByTimeAsync(10_000);
    const [first, again] = batches();
    expect(again.b + again.e[0].n0).toBe(first.b + first.e[0].n0);
    expect(again.s).toBe(first.s);
  });

  it('leaving the page sends the rest as a beacon', () => {
    start();
    note('page', { p: '/' });
    window.dispatchEvent(new Event('pagehide'));
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(JSON.parse(beacon.mock.calls[0][1]).e).toHaveLength(1);
  });

  it('leaving the page ends its time; an old tab closed later starts no new visit', () => {
    const state = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const kinds = () => beacon.mock.calls.flatMap(([, body]) => JSON.parse(body).e.map((e: { k: string }) => e.k));
    start();
    note('page', { p: '/' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(kinds()).toEqual(['page', 'hide']);
    jest.setSystemTime(Date.now() + 2 * IDLE_MS);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(kinds()).toEqual(['page', 'hide']);
    state.mockRestore();
  });

  it('never throws into the page, even when everything is broken', async () => {
    fetchMock.mockImplementation(() => { throw new Error('blocked'); });
    beacon.mockImplementation(() => { throw new Error('blocked'); });
    start();
    expect(() => { note('page', { p: '/' }); window.dispatchEvent(new Event('pagehide')); }).not.toThrow();
    await send();
  });

  it('a refused batch is dropped, not repeated for ever', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400 });
    start();
    note('page', { p: '/' });
    await send();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(batches()).toHaveLength(1);
  });
});

describe('the answer', () => {
  it('no answer or a no: no visitor id, no link, nothing saved about the visit', async () => {
    start('user1');
    note('page', { p: '/' });
    await send();
    setVisitChoice('no');
    note('page', { p: '/cart' });
    await send();
    for (const b of batches()) { expect(b.c).toBe(0); expect(b.v).toBeUndefined(); }
    expect(post).not.toHaveBeenCalled();
    expect(Object.keys(localStorage)).toEqual([CHOICE_KEY]);
  });

  it('OK part-way keeps the same visit, and links it once after login', async () => {
    start();
    note('page', { p: '/' });
    await send();
    setVisitChoice('yes');
    recorder!.setUser('user1');
    note('login_ok');
    await send();
    note('page', { p: '/cart' });
    await send();
    const all = batches();
    expect(new Set(all.map((b) => b.s)).size).toBe(1);
    expect(all[1]).toMatchObject({ c: 1, u: 1 });
    expect(all[1].v).toHaveLength(16);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/journey/link', { visit: all[0].s }, expect.anything());
  });

  it('OK, then no: the ids are removed here and on the server', async () => {
    setVisitChoice('yes');
    start();
    note('page', { p: '/' });
    await send();
    const { v, s } = batches()[0];
    setVisitChoice('no');
    expect(localStorage.getItem(VISIT_KEY)).toBeNull();
    const [url, options] = fetchMock.mock.calls.at(-1)!;
    expect(String(url)).toMatch(/\/visits\/forget$/);
    expect(JSON.parse(options.body)).toEqual({ v, s });
  });

  it('PostHog may start: at once when nobody is asked, only after OK when they are', () => {
    expect(mayRemember()).toBeNull();
    setAsking(false);
    expect(mayRemember()).toBe(true);
    setAsking(true);
    expect(mayRemember()).toBeNull();
    setVisitChoice('no');
    expect(mayRemember()).toBe(false);
    setVisitChoice('yes');
    expect(mayRemember()).toBe(true);
  });
});

describe('visits', () => {
  it('30 quiet minutes end a visit; the visitor stays the same and is now returning', () => {
    setVisitChoice('yes');
    const first = currentVisit(0);
    expect(currentVisit(IDLE_MS - 1)).toEqual(first);
    const later = currentVisit(3 * IDLE_MS);
    expect(later.visit).not.toBe(first.visit);
    expect(later).toMatchObject({ visitor: first.visitor, returning: true });
  });

  it('without a yes a new visit has no memory of the last', () => {
    const first = currentVisit(0);
    expect(currentVisit(IDLE_MS)).toMatchObject({ visitor: null, returning: false });
    expect(currentVisit(IDLE_MS).visit).not.toBe(first.visit);
  });

  it.each([
    ['https://www.shop.in/?gclid=1', '', 'google_ads'],
    ['https://www.shop.in/', 'https://www.google.co.in/', 'google'],
    ['https://www.shop.in/?utm_source=facebook&utm_medium=paid', '', 'meta_ads'],
    ['https://www.shop.in/?fbclid=1', 'https://l.instagram.com/', 'meta'],
    ['https://www.shop.in/?utm_source=whatsapp', '', 'whatsapp'],
    ['https://www.shop.in/?utm_source=poster', '', 'campaign'],
    ['https://www.shop.in/', 'https://blog.example/', 'other_site'],
    ['https://www.shop.in/', '', 'direct'],
    ['https://www.shop.in/cart', 'https://shop.in/', null],
  ])('%s from "%s" is %s', (landing, from, source) => {
    expect(visitSource(landing, from).source).toBe(source);
  });
});
