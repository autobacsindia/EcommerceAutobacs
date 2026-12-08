import { quoteIsForPin } from './quoteForPin';

const fees = (over: Record<string, unknown>) => ({ deliveryFees: { needsPin: false, pin: '682016', ...over } }) as never;
const feesOff = { deliveryFees: null } as never;

describe('quoteIsForPin — may a "you saved" popup speak yet?', () => {
  it.each(['', '68201', 'ABCDEF', '012345', undefined, null])('no valid PIN (%p) → never, fees on or off', (pin) => {
    expect(quoteIsForPin(fees({}), pin as never)).toBe(false);
    expect(quoteIsForPin(feesOff, pin as never)).toBe(false);
  });

  it('no quote yet → no', () => {
    expect(quoteIsForPin(null, '682016')).toBe(false);
    expect(quoteIsForPin(undefined, '682016')).toBe(false);
  });

  it('fees off → a valid PIN is enough (the quote does not depend on it)', () => {
    expect(quoteIsForPin(feesOff, '682016')).toBe(true);
  });

  it('fees on → only the quote the server priced for this very PIN', () => {
    expect(quoteIsForPin(fees({}), '682016')).toBe(true);
    expect(quoteIsForPin(fees({ needsPin: true, pin: null }), '682016')).toBe(false);
    expect(quoteIsForPin(fees({ pin: '110001' }), '682016')).toBe(false);
  });
});
