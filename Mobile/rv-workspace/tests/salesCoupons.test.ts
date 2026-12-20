import {
  cleanAmount, couponBody, couponProblem, customerMessage, dateText, discountText, endOfDayIST, DEFAULT_RULES,
} from '../src/lib/salesCoupons';

const draft = (over = {}) => ({ productIds: ['p1'], type: 'percentage' as const, value: '8', expiry: '', ...over });

describe('coupon form pre-check (the server checks again)', () => {
  const today = '2026-12-19';
  test('needs products and a positive discount', () => {
    expect(couponProblem(draft({ productIds: [] }), DEFAULT_RULES, today)).toBe('Pick at least one product.');
    expect(couponProblem(draft({ value: '' }), DEFAULT_RULES, today)).toBe('Enter the discount.');
    expect(couponProblem(draft({ value: '0' }), DEFAULT_RULES, today)).toBe('Enter the discount.');
    expect(couponProblem(draft({ value: '.' }), DEFAULT_RULES, today)).toBe('Enter the discount.');
  });
  test('percent is capped by the server\'s rule; a ₹ amount is left to the server', () => {
    expect(couponProblem(draft({ value: '11' }), DEFAULT_RULES, today)).toMatch(/At most 10% off/);
    expect(couponProblem(draft({ value: '10' }), DEFAULT_RULES, today)).toBe('');
    expect(couponProblem(draft({ value: '12' }), { ...DEFAULT_RULES, maxPercent: 15 }, today)).toBe('');
    expect(couponProblem(draft({ type: 'fixed', value: '5000' }), DEFAULT_RULES, today)).toBe('');
  });
  test('too many products, a past or broken expiry', () => {
    const many = Array.from({ length: 21 }, (_, i) => `p${i}`);
    expect(couponProblem(draft({ productIds: many }), DEFAULT_RULES, today)).toMatch(/20 products/);
    expect(couponProblem(draft({ expiry: '2026-12-18' }), DEFAULT_RULES, today)).toMatch(/already passed/);
    expect(couponProblem(draft({ expiry: '2026-02-30' }), DEFAULT_RULES, today)).toMatch(/real expiry/);
    expect(couponProblem(draft({ expiry: '2026-12-19' }), DEFAULT_RULES, today)).toBe('');
  });
});

describe('coupon body and wording', () => {
  test('the body sends only what the server reads; expiry is end of the India day', () => {
    expect(couponBody(draft())).toEqual({ productIds: ['p1'], type: 'percentage', value: 8 });
    expect(couponBody(draft({ type: 'fixed', value: '500', expiry: '2026-12-31' })))
      .toEqual({ productIds: ['p1'], type: 'fixed', value: 500, expiresAt: '2026-12-31T23:59:59+05:30' });
    expect(endOfDayIST('2026-12-20')).toBe('2026-12-20T23:59:59+05:30');
  });
  test('amount box keeps digits and one dot', () => {
    expect(cleanAmount('₹1,500.50')).toBe('1500.50');
    expect(cleanAmount('1.2.3')).toBe('1.23');
    expect(cleanAmount('abc')).toBe('');
  });
  test('discount and the customer message (RV web words)', () => {
    expect(discountText({ type: 'percentage', value: 8 })).toBe('8% off');
    expect(discountText({ type: 'fixed', value: 1500 })).toBe('₹1,500 off');
    expect(dateText('2026-12-31T18:29:59.000Z')).toBe('31 Dec 2026');
    expect(dateText(null)).toBe('');
    const one = { code: 'GTM-1', type: 'percentage' as const, value: 5, expiresAt: '2026-12-31T18:29:59.000Z', products: [{ id: 'a', name: 'Roof rack', slug: 'r' }] };
    expect(customerMessage(one)).toBe('Your Autobacs coupon: GTM-1 — 5% off on Roof rack. Add it to your cart on autobacsindia.com and enter the code at checkout. One-time use. Valid till 31 Dec 2026.');
    const two = { ...one, expiresAt: null, products: [...one.products, { id: 'b', name: 'Mat', slug: 'm' }] };
    expect(customerMessage(two)).toMatch(/on Roof rack, Mat\. Add them to your cart.*One-time use\.$/);
  });
});
