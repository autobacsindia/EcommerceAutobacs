/**
 * The team returns board must not say "Refunded" while the refund is only SENT.
 * ReturnRequest.status becomes 'refunded' at initiation; refund.status says whether
 * the money has actually arrived.
 */
import { stageOf } from '../services/returnService.js';

describe('return stage label', () => {
  const rr = (refundStatus) => ({ status: 'refunded', inspection: { passed: true }, refund: { status: refundStatus } });

  it('says "Refunded" only when the refund is completed', () => {
    expect(stageOf(rr('completed'))).toBe('Refunded');
  });
  it.each(['pending', 'processing'])('refund %s reads "on its way"', (s) => {
    expect(stageOf(rr(s))).toBe('Refund sent — on its way');
  });
  it('a refund Razorpay failed is not "Refunded"', () => {
    expect(stageOf(rr('failed'))).toBe('Refund failed — pay by hand');
  });
  it('an older row with no refund status keeps the plain label', () => {
    expect(stageOf({ status: 'refunded' })).toBe('Refunded');
    expect(stageOf({ status: 'refunded', refund: {} })).toBe('Refunded');
  });
  it('leaves the other stages alone', () => {
    expect(stageOf({ status: 'pending' })).toBe('Check 1 — evidence');
    expect(stageOf({ status: 'received', inspection: { passed: true }, refund: { status: 'processing' } })).toBe('Refund sent');
    expect(stageOf({ status: 'cancelled' })).toBe('Cancelled');
  });
});
