import { cleanName, NAME_MAX, statusUntil } from '../src/lib/profile';

describe('statusUntil', () => {
  const now = new Date(2026, 11, 2, 15, 30, 0);
  it('never clears → null', () => expect(statusUntil('never', now)).toBeNull());
  it('1 hour', () => expect(new Date(statusUntil('hour', now)!).getTime() - now.getTime()).toBe(3_600_000));
  it('today ends at local midnight, same day', () => {
    const d = new Date(statusUntil('today', now)!);
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 11, 2, 23, 59]);
  });
  it('this week = 7 days', () => expect(new Date(statusUntil('week', now)!).getTime() - now.getTime()).toBe(7 * 86_400_000));
});

describe('cleanName', () => {
  it('collapses spaces', () => expect(cleanName('  Arjun   Menon ')).toEqual({ name: 'Arjun Menon', error: null }));
  it('empty is refused', () => expect(cleanName('   ').error).toMatch(/name/));
  it('too long is refused', () => expect(cleanName('a'.repeat(NAME_MAX + 1)).error).toMatch(String(NAME_MAX)));
  it('exactly the limit is fine', () => expect(cleanName('a'.repeat(NAME_MAX)).error).toBeNull());
});
