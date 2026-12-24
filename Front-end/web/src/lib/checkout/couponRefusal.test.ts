import { couponRefusal } from './couponRefusal';

const refused = { couponError: 'Too small', couponErrorCode: null };

describe('couponRefusal', () => {
  it("is the server's sentence for the coupon on the cart", () => {
    expect(couponRefusal(refused, 'A', 'A')).toBe('Too small');
  });
  it('ignores a quote that priced another code, or an empty cart coupon', () => {
    expect(couponRefusal(refused, 'B', 'A')).toBeNull();
    expect(couponRefusal(refused, null, null)).toBeNull();
    expect(couponRefusal(null, 'A', 'A')).toBeNull();
  });
  it('is silent when the coupon works, or only credits a referrer', () => {
    expect(couponRefusal({ couponError: null, couponErrorCode: null }, 'A', 'A')).toBeNull();
    expect(couponRefusal({ couponError: 'Used', couponErrorCode: 'affiliate_no_discount' }, 'A', 'A')).toBeNull();
  });
});
