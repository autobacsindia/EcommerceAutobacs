import {
  blankDraft, cleanAmount, couponBody, couponProblem, DEFAULT_RULES as R, emailLink, expiryChoices, expiryLabel, maxFlat, offText, sharedText, validTill,
  whatsappLink, whatsappMessage, type CouponDraft, type SalesCoupon,
} from '../src/lib/salesCoupons';

const draft = (over: Partial<CouponDraft> = {}): CouponDraft => ({ ...blankDraft(R), name: 'Rahul Gift', phone: '98470 12345', value: '2000', ...over });
const coupon: SalesCoupon = {
  id: 'c1', code: 'GIFT-1', name: 'Rahul Gift', customer: { name: 'Rahul', phone: '9847012345' }, type: 'fixed', value: 2000, minOrder: 25000, maxDiscount: null,
  expiresAt: '2026-12-22T11:00:00.000Z', createdAt: '2026-12-22T10:30:00.000Z', status: 'unused', order: null, shares: [], products: [],
};

describe('gift coupon form pre-check (the server checks again)', () => {
  test('a name, a real mobile and a discount are needed', () => {
    expect(couponProblem(draft(), R)).toBe('');
    expect(couponProblem(draft({ name: ' ab ' }), R)).toMatch(/Give the coupon a name/);
    expect(couponProblem(draft({ name: 'x'.repeat(41) }), R)).toMatch(/40 characters/);
    expect(couponProblem(draft({ phone: '12345' }), R)).toMatch(/Too short/);
    for (const value of ['', '0', '.']) expect(couponProblem(draft({ value }), R)).toBe('Enter the discount.');
  });
  test('the minimum order and the caps follow the server’s rules', () => {
    expect(couponProblem(draft({ minOrder: '' }), R)).toMatch(/minimum order in whole rupees/);
    expect(couponProblem(draft({ minOrder: '9999' }), R)).toMatch(/cannot be below ₹10,000/);
    expect(maxFlat(R, 10000)).toBe(1000);
    expect(maxFlat(R, 100000)).toBe(2500);
    expect(couponProblem(draft({ value: '2500' }), R)).toBe('');
    expect(couponProblem(draft({ value: '2501' }), R)).toMatch(/At most ₹2,500 off/);
    expect(couponProblem(draft({ minOrder: '10000', value: '1001' }), R)).toMatch(/At most ₹1,000 off on a ₹10,000/);
    expect(couponProblem(draft({ value: '99.5' }), R)).toMatch(/whole rupees/);
    expect(couponProblem(draft({ type: 'percentage', value: '6' }), R)).toMatch(/At most 5% off/);
    expect(couponProblem(draft({ type: 'percentage', value: '6' }), { ...R, maxPercent: 8 })).toBe('');
  });
  test('the body is what the server reads: ten digits, numbers, minutes', () => {
    expect(couponBody(draft({ name: ' Rahul Gift ', phone: '+91 98470 12345', customerName: ' Rahul ', minutes: 60 }))).toEqual({
      name: 'Rahul Gift', customerPhone: '9847012345', customerName: 'Rahul', type: 'fixed', value: 2000, minOrder: 25000, expiresInMinutes: 60,
    });
  });
  test('how long it lasts', () => {
    expect(expiryChoices({ ...R, longestExpiryMinutes: 120 })).toEqual([15, 30, 60, 120]);
    expect([15, 60, 1440].map(expiryLabel)).toEqual(['15 minutes', '1 hour', '24 hours']);
  });
  test('amount box keeps digits and one dot', () => {
    expect(['₹1,500.50', '1.2.3', 'abc'].map(cleanAmount)).toEqual(['1500.50', '1.23', '']);
  });
});

describe('what is sent to the customer', () => {
  test('discount words', () => {
    expect(offText(coupon)).toBe('₹2,000 off');
    expect(offText({ type: 'percentage', value: 5, maxDiscount: 2500 })).toBe('5% off (up to ₹2,500)');
    expect(offText({ type: 'percentage', value: 5, maxDiscount: null })).toBe('5% off');
  });
  test('the WhatsApp message carries the coupon’s own figures and opens that customer’s chat', () => {
    const m = whatsappMessage(coupon, 'Anu');
    expect(m).toContain('Hi Rahul!');
    expect(m).toContain('*₹2,000 off* on your order of ₹25,000 or more.');
    expect(m).toContain('Code: *GIFT-1*');
    expect(m).toContain(`Valid till ${validTill(coupon.expiresAt)}. One use`);
    expect(m).toMatch(/— Anu, Autobacs India$/);
    const url = whatsappLink(coupon, 'Anu');
    expect(url.startsWith('https://wa.me/919847012345?text=')).toBe(true);
    expect(decodeURIComponent(url.split('text=')[1])).toBe(m);
  });
  test('an older coupon with no customer, name or expiry still words cleanly', () => {
    const old = { ...coupon, customer: null, expiresAt: null };
    expect(whatsappLink(old, '').startsWith('https://wa.me/?text=')).toBe(true);
    expect(whatsappMessage(old, '')).toMatch(/^Hi! .*\n[\s\S]*\nOne use, for your mobile number only\.\n[\s\S]*— Autobacs India$/);
    expect(emailLink(old, '')).not.toContain('undefined');
    expect(decodeURIComponent(emailLink(old, ''))).not.toContain('Valid till');
  });
  test('where it was shared', () => {
    expect(sharedText([])).toBe('Not shared yet');
    expect(sharedText(undefined)).toBe('Not shared yet');
    expect(sharedText([{ channel: 'whatsapp', at: coupon.createdAt }, { channel: 'copy', at: coupon.createdAt }, { channel: 'whatsapp', at: coupon.createdAt }]))
      .toMatch(/^Shared \(WhatsApp, copied\) · last /);
  });
});
