import { createAdminSiteApi, createMockAdminSiteApi, type PressBody, type PressItem, type TradePrice } from '../src/api/adminSite';
import { ApiError, type Http } from '../src/api/http';
import {
  EMPTY_PRESS, pressBody, pressDraftOf, reelSteps, rejectReason, samePress, sameTrade, searchPress, tradeBody, tradeChanges, tradeRows,
} from '../src/lib/adminSite';
import { createSendGuard } from '../src/lib/sendOnce';
import { allPress } from '../src/marketing/findPress';

describe('reels', () => {
  test('only the steps the server allows are offered', () => {
    expect(reelSteps({ status: 'pending', mp4Url: null })).toEqual({ approve: true, reject: true, remove: false });
    expect(reelSteps({ status: 'approved', mp4Url: 'x' })).toEqual({ approve: false, reject: false, remove: true });
    expect(reelSteps({ status: 'rejected', mp4Url: 'x' }).approve).toBe(true);
    // The conversion failed: there is nothing to play, so it can never go live.
    expect(reelSteps({ status: 'rejected', mp4Url: null }).approve).toBe(false);
    for (const status of ['removed', 'processing'] as const) expect(Object.values(reelSteps({ status, mp4Url: 'x' }))).toEqual([false, false, false]);
  });
  test('a reason is a choice, words, or both, and never over the limit', () => {
    expect(rejectReason('', '  ')).toBe('');
    expect(rejectReason('Wrong product tagged', ' Tag the lamp ')).toBe('Wrong product tagged. Tag the lamp');
    expect(rejectReason('', 'x'.repeat(400))).toHaveLength(300);
  });
  test('a second decision is refused, and the first one stays', async () => {
    const api = createMockAdminSiteApi();
    await api.rejectReel('v1', 'Too dark');
    await expect(api.rejectReel('v1', 'Again')).rejects.toMatchObject({ status: 409 });
    expect((await api.reels('rejected')).reels[0].rejectReason).toBe('Too dark');
  });
});

const press: PressBody = { publication: 'Demo Daily', date: '', headline: 'A & B', excerpt: '', url: 'https://example.test/a', image: '', tilt: null, tape: '', order: 0, featured: false, status: 'published' };
const item = (id: string, over: Partial<PressItem> = {}): PressItem => ({ ...press, _id: id, createdAt: '2026-01-01', ...over });

describe('press coverage', () => {
  test('what is missing or wrong is named', () => {
    expect(Object.keys(pressBody(EMPTY_PRESS).errors).sort()).toEqual(['headline', 'publication', 'url']);
    const d = pressDraftOf(item('1'));
    expect(pressBody(d)).toEqual({ body: press, errors: {} });
    for (const [k, v] of [['url', 'javascript:x'], ['image', 'pic.jpg'], ['tilt', '6'], ['tilt', 'abc'], ['order', '1.5']] as const) {
      expect(pressBody({ ...d, [k]: v })).toMatchObject({ body: null, errors: { [k]: expect.any(String) } });
    }
    expect(pressBody({ ...d, tilt: '-2.5', order: '' }).body).toMatchObject({ tilt: -2.5, order: 0 });
  });
  test('search looks at the headline and the publication', () => {
    const rows = [item('1'), item('2', { headline: 'Other', publication: 'Times' })];
    expect(searchPress(rows, 'times').map((p) => p._id)).toEqual(['2']);
    expect(searchPress(rows, ' ')).toHaveLength(2);
  });
  test('a lost answer never adds the story twice, even when it is on a later page', async () => {
    const saved = [item('old', { url: 'https://example.test/z' })];
    let sends = 0;
    const api = { press: async (_s: string, page: number) => ({ rows: page === 2 ? saved : [], page, pages: 2 }) };
    const guard = createSendGuard();
    const add = () => guard.run({
      key: 'form-1', what: 'a',
      send: async () => { sends += 1; saved.push(item(`n${sends}`)); throw new ApiError('No internet', 0); },
      list: async () => samePress(await allPress(api), press),
    });
    await expect(add()).resolves.toBe('found');
    expect(sends).toBe(1);
  });
  test('too many pages to check is an error, not "not found"', async () => {
    await expect(allPress({ press: async (_s, page) => ({ rows: [], page, pages: 99 }) })).rejects.toThrow('too many');
  });
});

describe('Carkart trade price', () => {
  const saved: TradePrice = { price: 900, breaks: [{ minQty: 10, price: 850 }], variants: [] };
  test('sent as typed, with empty lines dropped', () => {
    const rows = { product: { price: ' 880 ', breaks: [{ qty: '10', price: '800' }, { qty: ' ', price: '' }] } };
    expect(tradeBody(rows, null)).toEqual({ price: '880', breaks: [{ minQty: '10', price: '800' }] });
    expect(tradeChanges(rows, saved, null)).toEqual(['from ₹900, 10 or more ₹850 to ₹880, 10 or more ₹800']);
  });
  test('every model is sent, the untouched ones too, or the server would clear them', () => {
    const t: TradePrice = { price: null, breaks: [], variants: [{ variantId: 'a', price: 5, breaks: [] }] };
    const rows = { ...tradeRows(t), b: { price: '7', breaks: [] } };
    expect(tradeBody(rows, ['a', 'b', 'c'])).toEqual({ variants: [{ variantId: 'a', price: '5', breaks: [] }, { variantId: 'b', price: '7', breaks: [] }, { variantId: 'c', price: '', breaks: [] }] });
    expect(tradeChanges(rows, t, [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }])).toEqual(['B: from Ask for price to ₹7']);
  });
  test('nothing changed, nothing to save; a change by someone else is noticed', () => {
    expect(tradeChanges(tradeRows(saved), saved, null)).toEqual([]);
    expect(sameTrade(saved, { ...saved, breaks: [{ minQty: 10, price: 850 }] })).toBe(true);
    expect(sameTrade(saved, { ...saved, price: 890 })).toBe(false);
  });
});

test('the requests are RV web’s', async () => {
  const calls: unknown[] = [];
  const on = (m: string) => async (path: string, body?: unknown) => { calls.push(body === undefined ? [m, path] : [m, path, body]); return {}; };
  const api = createAdminSiteApi({ get: on('GET'), post: on('POST'), put: on('PUT') } as unknown as Http);
  await expect(api.reels('pending', 'c1')).resolves.toEqual({ reels: [], nextCursor: null });
  await api.approveReel('v1');
  await api.rejectReel('v1', 'Too dark');
  await api.removeReel('v1');
  await expect(api.press('draft', 2)).resolves.toEqual({ rows: [], page: 2, pages: 1 });
  await api.addPress(press);
  await api.savePress('n1', press);
  await api.pressUploadTarget('image/jpeg');
  await api.tradePrice('p1');
  await api.setTradePrice('p1', { price: '5', breaks: [] });
  expect(calls).toEqual([
    ['GET', '/admin/reels?status=pending&limit=20&cursor=c1'],
    ['POST', '/admin/reels/v1/approve', {}], ['POST', '/admin/reels/v1/reject', { reason: 'Too dark' }], ['POST', '/admin/reels/v1/remove', {}],
    ['GET', '/media/admin/press?page=2&limit=50&status=draft'], ['POST', '/media/admin/press', press], ['PUT', '/media/admin/press/n1', press],
    ['POST', '/uploads/signature', { folder: 'media', files: [{ contentType: 'image/jpeg' }] }],
    ['GET', '/products/p1/trade-price'], ['PUT', '/products/p1/trade-price', { price: '5', breaks: [] }],
  ]);
});
