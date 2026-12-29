import { ApiError, type Http } from '../src/api/http';
import { followUpBody } from '../src/api/leads';
import { createPromoApi, promoPaths } from '../src/api/promo';
import { couponLines, heldByOther, lastText, stageText, whoText, type CouponFollowUp, type LeadCoupon } from '../src/lib/couponFollowUp';
import { asksNoBuy, followUpProblem, type FollowUpForm } from '../src/lib/leads';

const free: CouponFollowUp = { state: 'free', kind: 'lead', mine: false, leadId: null, name: null, result: null, noBuyReason: null, nextAt: null, overdue: false, closedReason: null };
const binu: CouponFollowUp = { ...free, state: 'held', name: 'Binu', result: 'Responded', noBuyReason: 'Price too high' };

describe('who is following up a coupon customer', () => {
  test('in words, from the server’s state', () => {
    expect(whoText(free)).toBe('Nobody is following up yet');
    expect(whoText(binu)).toBe('Binu is following up');
    expect(whoText({ ...binu, mine: true })).toBe('You are following up');
    expect(whoText({ ...free, state: 'closed', closedReason: 'Not interested' })).toBe('Follow-up closed: Not interested');
    expect(lastText(binu)).toBe('Last result: Responded · Why not bought: Price too high');
    expect([heldByOther(binu), heldByOther({ ...binu, mine: true }), heldByOther(undefined)]).toEqual([true, false, false]);
  });
  test('a coupon in the cart is said as now, never as a time it was applied', () => {
    expect(stageText({ key: 'cart', at: '2026-12-29T05:00:00Z' })).toBe('Coupon is in their cart now, no order yet');
  });
  test('the coupon on a lead', () => {
    const c: LeadCoupon = { kind: 'qr', code: 'A', status: 'expired', expiresAt: '2026-12-22T05:00:00Z', minOrder: 25000, stage: { key: 'took', at: null }, order: null, noBuyReason: { key: 'price', label: 'Price too high' }, reasons: [] };
    const lines = couponLines(c);
    expect(lines[0]).toBe('Took the coupon, no order with it');
    expect(lines[1]).toMatch(/^Expired .* · for orders of ₹25,000 or more$/);
    expect(lines[2]).toBe('Why not bought: Price too high');
  });
});

describe('picking', () => {
  const http = (post: Http['post']) => createPromoApi({ post } as unknown as Http);
  test('each kind goes to its own address', async () => {
    const paths: string[] = [];
    const api = http((async (p: string) => { paths.push(p); return { outcome: 'claimed', followUp: binu }; }) as Http['post']);
    await api.pickCoupon('qr', 'a b'); await api.pickCoupon('gift', 'g1');
    expect(paths).toEqual(['/staff/qr-campaigns/registrations/a%20b/follow-up', '/staff/sales-coupons/g1/follow-up']);
    expect(promoPaths.registrations('q1', { show: 'to_follow_up' })).toBe('/staff/qr-campaigns/q1/registrations?show=to_follow_up');
  });
  test('someone was quicker: who, not an error; any other failure still fails', async () => {
    const taken = http(async () => { throw new ApiError('Binu is already following up this customer.', 409, undefined, { outcome: 'taken', followUp: binu }); });
    await expect(taken.pickCoupon('qr', 'r')).resolves.toEqual({ outcome: 'taken', message: 'Binu is already following up this customer.', followUp: binu });
    const down = http(async () => { throw new ApiError('Server error', 500); });
    await expect(down.pickCoupon('qr', 'r')).rejects.toThrow('Server error');
  });
});

describe('why they did not buy', () => {
  const rules = { hasDeadline: false, lateReasonNeeded: false, noBuyReasons: [{ key: 'price', label: 'Price', needsNote: false }, { key: 'other', label: 'Other', needsNote: true }] };
  const f = (over: Partial<FollowUpForm>): FollowUpForm => ({ status: '', note: '', nextAt: '', lateReason: '', noBuyReason: '', ...over });
  test('needed after speaking to them, optional when they did not answer, never on other leads', () => {
    expect(followUpProblem(f({ status: 'not_interested' }), rules)).toBe('Pick why they did not buy.');
    expect(followUpProblem(f({ status: 'responded', noBuyReason: 'price' }), rules)).toBeNull();
    expect(followUpProblem(f({ status: 'responded', noBuyReason: 'other' }), rules)).toBe('Type the reason in the note.');
    expect(followUpProblem(f({ status: 'no_response' }), rules)).toBeNull();
    expect(asksNoBuy({ status: 'converted' }, rules)).toBe(false);
    expect(followUpProblem(f({ status: 'not_interested' }), { hasDeadline: false, lateReasonNeeded: false })).toBeNull();
  });
  test('sent only when picked', () => {
    expect(followUpBody({ status: 'responded', note: '', noBuyReason: 'price' })).toEqual({ status: 'responded', note: '', noBuyReason: 'price' });
    expect(followUpBody({ status: 'responded', note: '' })).toEqual({ status: 'responded', note: '' });
  });
});
