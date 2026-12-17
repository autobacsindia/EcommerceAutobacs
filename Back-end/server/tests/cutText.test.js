import { cutText } from '../utils/cutText.js';

describe('cutText', () => {
  it('never splits an emoji', () => {
    expect(cutText('hi 👍', 4)).toBe('hi ');
    expect(cutText('hi 👍', 5)).toBe('hi 👍');
    expect(cutText('👍👍👍', 5)).toBe('👍👍');
    expect(/�|[\uD800-\uDBFF]$/.test(cutText('a👨‍👩‍👧', 3))).toBe(false);
  });

  it('keeps short text as it is and tolerates null', () => {
    expect(cutText('hello', 140)).toBe('hello');
    expect(cutText(null, 10)).toBe('');
    expect(cutText(12345, 3)).toBe('123');
  });

  it('never returns more UTF-16 units than the limit', () => {
    const long = '😀'.repeat(3000);
    expect(cutText(long, 4096).length).toBeLessThanOrEqual(4096);
    expect(cutText(long, 4096).length % 2).toBe(0);
  });
});
