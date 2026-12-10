import { displayName } from './categoryDisplayName';

describe('category displayName', () => {
  it('capitalises a lower-case stored name (the /categories/steering-trim heading)', () => {
    expect(displayName('steering trim')).toBe('Steering trim');
  });
  it('keeps the rest of the name as stored', () => {
    expect(displayName('LED lights')).toBe('LED lights');
    expect(displayName('Body Kits')).toBe('Body Kits');
  });
  it('empty or missing name gives empty string (caller falls back)', () => {
    expect(displayName(undefined)).toBe('');
    expect(displayName(null)).toBe('');
    expect(displayName('   ')).toBe('');
  });
});
