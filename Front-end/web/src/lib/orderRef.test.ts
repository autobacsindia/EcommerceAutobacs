import { customerOrderRef } from './orderRef';

describe('customerOrderRef (mirrors the server)', () => {
  it('formats an order id as AB- + last 8, upper case', () => {
    expect(customerOrderRef('64b7f0c2a1b2c3d4c969b00f')).toBe('AB-C969B00F');
  });
  it('is empty for a missing or malformed id', () => {
    expect(customerOrderRef(undefined)).toBe('');
    expect(customerOrderRef('')).toBe('');
    expect(customerOrderRef('C969B00F')).toBe('');
  });
});
