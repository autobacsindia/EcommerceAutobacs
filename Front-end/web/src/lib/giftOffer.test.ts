import fs from 'fs';
import path from 'path';
import { cleanSource, codeStart, forgetGift, isGiftPath, isGiftSlug, readGift, saveGift, timeLeft, validFor } from './giftOffer';

describe('giftOffer', () => {
  beforeEach(() => window.localStorage.clear());

  it('shows how the code will start while the visitor types', () => {
    expect(codeStart('Vyshnav K', '98470 12314')).toEqual({ letters: 'VYSH', digits: '14' });
    expect(codeStart('José', '98')).toEqual({ letters: 'JOSE', digits: '' });
    expect(codeStart('', '')).toEqual({ letters: '', digits: '' });
  });

  it('counts down and stops at zero', () => {
    const now = Date.parse('2026-12-22T10:00:00Z');
    expect(timeLeft('2026-12-29T10:00:00Z', now)).toBe('7d 00:00:00');
    expect(timeLeft('2026-12-23T10:00:00Z', now)).toBe('1d 00:00:00');
    expect(timeLeft('2026-12-23T09:59:59Z', now)).toBe('23:59:59');
    expect(timeLeft('2026-12-22T10:01:05Z', now)).toBe('00:01:05');
    expect(timeLeft('2026-12-22T10:00:00Z', now)).toBeNull();
    expect(timeLeft('nonsense', now)).toBeNull();
  });

  it('says how long a coupon works in plain words', () => {
    expect(validFor(168)).toBe('7 days');
    expect(validFor(24)).toBe('24 hours');
    expect(validFor(36)).toBe('36 hours');
  });

  it('remembers only what is printed on the card', () => {
    const c = { code: 'VYSH14128', firstName: 'Vyshnav', expiresAt: '2026-12-23T10:00:00.000Z' };
    saveGift('new-year', { ...c, email: 'v@example.com', phone: '9847012314' } as never);
    expect(JSON.stringify({ ...window.localStorage })).not.toMatch(/example\.com|98470/);
    expect(readGift('new-year')).toEqual(c);
    expect(readGift('other-offer')).toBeNull();
    forgetGift('new-year');
    expect(readGift('new-year')).toBeNull();
  });

  it('ignores a damaged saved card', () => {
    window.localStorage.setItem('autobacs:gift:x-y', '{"code":"<b>","firstName":1}');
    expect(readGift('x-y')).toBeNull();
    window.localStorage.setItem('autobacs:gift:x-y', 'not json');
    expect(readGift('x-y')).toBeNull();
  });

  it('accepts only clean link names and sources', () => {
    expect(isGiftSlug('new-year')).toBe(true);
    for (const bad of ['', 'a', '../admin', 'New', 'a b', '-ab']) expect(isGiftSlug(bad)).toBe(false);
    expect(cleanSource('instagram')).toBe('instagram');
    for (const bad of ['a@b.com', undefined, ['x'], 'x'.repeat(40)]) expect(cleanSource(bad)).toBe('');
    expect(isGiftPath('/gift/new-year')).toBe(true);
    expect(isGiftPath('/gifts')).toBe(false);
  });

  // The rates must never reach a browser (owner): not in this page's code, copy or styles.
  it('no customer file mentions a percentage or a discount rate', () => {
    const src = path.join(process.cwd(), 'src');
    const files = ['lib/giftOffer.ts', 'components/gift/GiftLanding.tsx', 'components/gift/GiftCard.tsx', 'app/gift/[slug]/page.tsx', 'app/q/[slug]/route.ts'];
    for (const f of files) {
      const text = fs.readFileSync(path.join(src, f), 'utf8');
      expect(text).not.toMatch(/\d\s*%[^)`]|percent(age)?\s*[:=]|per cent/i);
    }
  });
});
