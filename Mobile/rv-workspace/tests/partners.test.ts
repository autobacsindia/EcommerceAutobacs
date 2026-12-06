import { createPartnersApi, partnerPaths } from '../src/api/partners';
import { createMockPartnersApi } from '../src/api/partnersMock';
import { ACCOUNT_TABS, LISTING_TABS, moveLabel, overrideFields, paiseText, pctText, typedPrice } from '../src/lib/partners';
import type { Http } from '../src/api/http';

function fakeHttp(answer: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return answer; };
  return { http: { get: on('GET'), post: on('POST'), put: on('PUT'), patch: on('PATCH'), del: on('DELETE') } as unknown as Http, calls };
}

describe('supplier partners: the web panel’s own requests', () => {
  test('lists are keyset pages by status', () => {
    expect(partnerPaths.accounts('in_review')).toBe('/procurement/partners/accounts?status=in_review');
    expect(partnerPaths.accounts('approved', 'abc/1')).toBe('/procurement/partners/accounts?status=approved&after=abc%2F1');
    expect(partnerPaths.listings('submitted')).toBe('/procurement/partners/listings?status=submitted');
    expect(partnerPaths.stock('')).toBe('/procurement/partners/stock');
    expect(partnerPaths.stock('low', 'c2')).toBe('/procurement/partners/stock?stock=low&after=c2');
    expect(partnerPaths.priceReviews('pending')).toBe('/procurement/partners/price-reviews?status=pending');
  });

  test('decisions send exactly what RV web sends', async () => {
    const { http, calls } = fakeHttp({ account: { id: 'a1' }, review: { id: 'r1' } });
    const api = createPartnersApi(http);
    await api.approveAccount('a/1', { mode: 'new' });
    await api.approveAccount('a1', { mode: 'link', supplierId: 's9', copyBank: true });
    await api.accountAction('a1', 'request-changes', 'Clearer GST photo please');
    await api.accountAction('a1', 'unsuspend', '');
    await api.listingAction('l1', 'reject', 'We already sell this');
    await api.applyPrice('r1', { price: 3035 });
    await api.applyPrice('r1', { price: 2900, ...overrideFields(true, ' festival offer ') });
    await api.keepPrice('r1', overrideFields(false, 'ignored'));
    expect(calls).toEqual([
      { method: 'POST', path: '/procurement/partners/accounts/a%2F1/approve', body: { mode: 'new' } },
      { method: 'POST', path: '/procurement/partners/accounts/a1/approve', body: { mode: 'link', supplierId: 's9', copyBank: true } },
      { method: 'POST', path: '/procurement/partners/accounts/a1/request-changes', body: { note: 'Clearer GST photo please' } },
      { method: 'POST', path: '/procurement/partners/accounts/a1/unsuspend', body: { note: '' } },
      { method: 'POST', path: '/procurement/partners/listings/l1/reject', body: { note: 'We already sell this' } },
      { method: 'POST', path: '/procurement/partners/price-reviews/r1/apply', body: { price: 3035 } },
      { method: 'POST', path: '/procurement/partners/price-reviews/r1/apply', body: { price: 2900, override: true, overrideReason: 'festival offer' } },
      { method: 'POST', path: '/procurement/partners/price-reviews/r1/keep', body: {} },
    ]);
  });

  test('an empty answer is an empty page', async () => {
    const api = createPartnersApi(fakeHttp({}).http);
    await expect(api.accounts('approved', null)).resolves.toEqual({ items: [], nextCursor: null });
    await expect(api.priceReviews('pending', null)).resolves.toEqual({ items: [], nextCursor: null });
  });
});

describe('supplier partners: formatting only, no price maths', () => {
  test('the server’s paise and basis points are printed, never recalculated', () => {
    expect(paiseText(180000)).toBe('₹1,800');
    expect(paiseText(199950)).toBe('₹1,999.5');
    expect(paiseText(null)).toBe('—');
    expect(pctText(3000)).toBe('30%');
    expect(pctText(1250)).toBe('12.5%');
    expect(pctText(-340)).toBe('-3.4%');
    expect(pctText(undefined)).toBe('—');
  });

  test('a typed price is only checked for shape — whole rupees — before it is sent', () => {
    expect(typedPrice('3035')).toBe(3035);
    expect(typedPrice(' ₹3,035 ')).toBe(3035);
    expect(typedPrice('3035.50')).toBeNull();
    expect(typedPrice('0')).toBeNull();
    expect(typedPrice('-5')).toBeNull();
    expect(typedPrice('')).toBeNull();
    expect(typedPrice('abc')).toBeNull();
  });

  test('tabs and stock lines read as on RV web', () => {
    expect(ACCOUNT_TABS.map((t) => t.value)).toEqual(['approved', 'in_review', 'changes_requested', 'suspended', 'rejected']);
    expect(LISTING_TABS.map((t) => t.value)).toEqual(['submitted', 'changes_requested', 'live', 'rejected', 'withdrawn']);
    expect(moveLabel({ reason: 'received', delta: 10, variantName: '', qtyAfter: 14 })).toBe('Received +10 → 14');
    expect(moveLabel({ reason: 'sold', delta: -2, variantName: 'Black', qtyAfter: 3 })).toBe('Sold -2 (Black) → 3');
  });
});

describe('supplier partners demo: a decision is taken once', () => {
  test('a price below the floor is refused until a reason is given; a second press is a 409', async () => {
    const api = createMockPartnersApi();
    await expect(api.applyPrice('pr1', { price: 11000 })).rejects.toMatchObject({ status: 422, code: 'BELOW_COST' });
    await expect(api.applyPrice('pr1', { price: 12500 })).rejects.toMatchObject({ status: 422, code: 'BELOW_FLOOR' });
    await expect(api.applyPrice('pr1', { price: 12500, override: true, overrideReason: 'ok' })).rejects.toMatchObject({ code: 'BELOW_FLOOR' });
    expect((await api.priceReviews('pending', null)).items).toHaveLength(1);
    const done = await api.applyPrice('pr1', { price: 12500, ...overrideFields(true, 'Clearing old stock') });
    expect(done).toMatchObject({ status: 'applied', decidedPrice: 12500, note: 'Below floor: Clearing old stock' });
    expect(done).not.toHaveProperty('floorPrice');
    await expect(api.keepPrice('pr1', {})).rejects.toMatchObject({ status: 409 });
    expect((await api.counts()).priceReviews).toBe(0);
  });

  test('approving a supplier twice is refused; ask-to-fix needs words', async () => {
    const api = createMockPartnersApi();
    const r = await api.approveAccount('pa1', { mode: 'link', supplierId: 's1', copyBank: true });
    expect(r).toMatchObject({ bankChanged: true, account: { status: 'approved', supplierId: 's1' } });
    await expect(api.approveAccount('pa1', { mode: 'new' })).rejects.toMatchObject({ status: 409 });
    await expect(api.listingAction('pl1', 'request-changes', ' ')).rejects.toMatchObject({ status: 400 });
    await api.listingAction('pl1', 'reject', 'Duplicate of ours');
    await expect(api.listingAction('pl1', 'reject', 'again please')).rejects.toMatchObject({ status: 409 });
  });
});
