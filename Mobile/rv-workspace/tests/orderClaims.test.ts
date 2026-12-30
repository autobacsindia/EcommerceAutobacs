import { claimsPath, createOrderClaimsApi } from '../src/api/orderClaims';
import { EMPTY_CLAIM, estimateText, isEmptyClaim, newClaimId, pickedOrder, type ClaimOrderOption } from '../src/lib/orderClaims';

const option = (over: Partial<ClaimOrderOption> = {}): ClaimOrderOption => ({
  id: 'o1', orderNumber: '#1A2B3C4D', date: '', totalAmount: 40000, customer: '', city: '', items: [], block: null,
  phoneMatches: false, estimate: { points: 864.41, paymentChecked: true }, ...over,
});
const blocked = option({ id: 'o2', block: { code: 'unpaid', text: 'Not paid yet' }, estimate: null });

describe('order claims', () => {
  test('one filled field is enough; blanks are not', () => {
    expect(isEmptyClaim({ ...EMPTY_CLAIM, note: '  ' })).toBe(true);
    for (const k of Object.keys(EMPTY_CLAIM)) expect(isEmptyClaim({ ...EMPTY_CLAIM, [k]: 'x' })).toBe(false);
  });

  test('a claim id is what the server accepts: 24 hex characters, time first', () => {
    const id = newClaimId(1798500000000);
    expect(id).toMatch(/^[a-f0-9]{24}$/);
    expect(parseInt(id.slice(0, 8), 16)).toBe(1798500000);
  });

  test('the only order is picked for you; several need a tap; a blocked one never counts', () => {
    expect(pickedOrder([option()], null)?.id).toBe('o1');
    expect(pickedOrder([option(), option({ id: 'o3' })], null)).toBeNull();
    expect(pickedOrder([option(), option({ id: 'o3' })], 'o3')?.id).toBe('o3');
    expect(pickedOrder([blocked], 'o2')).toBeNull();
    expect(pickedOrder([option(), blocked], null)).toBeNull();
  });

  test('says what approving gives', () => {
    expect(estimateText(option())).toBe('Gives 864.41 points');
    expect(estimateText(option({ estimate: { points: 0, paymentChecked: false } }))).toMatch(/payment records/);
    expect(estimateText(blocked)).toBe('');
  });

  test('calls the same endpoints as RV web; a phone number never goes in the address', async () => {
    const post = jest.fn().mockResolvedValue({ claim: {}, orders: [] });
    const api = createOrderClaimsApi({ http: { post } as never });
    await api.match({ orderRef: '', phone: '9812345678' });
    await api.submit({ ...EMPTY_CLAIM, note: 'x' }, 'abc', null);
    await api.orders('c1', '9812345678');
    await api.approve('c1', 'o1');
    await api.reject('c1', ' no ');
    expect(post.mock.calls).toEqual([
      ['/order-claims/match', { orderRef: '', phone: '9812345678' }],
      ['/order-claims', { ...EMPTY_CLAIM, note: 'x', claimId: 'abc' }],
      ['/order-claims/c1/orders', { search: '9812345678' }],
      ['/order-claims/c1/approve', { orderId: 'o1' }],
      ['/order-claims/c1/reject', { reason: 'no' }],
    ]);
    expect(claimsPath({ mine: true, status: 'all' })).toBe('/order-claims/mine');
    expect(claimsPath({ mine: false, status: 'waiting', cursor: 'z' })).toBe('/order-claims?status=waiting&cursor=z');
  });
});
