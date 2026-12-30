import { LOCK_AFTER_MS, shouldAsk, shouldLock } from '../src/settings/lockRules';

describe('app lock timing', () => {
  const base = { enabled: true, inCall: false, leftAt: 1_000, now: 1_000 + LOCK_AFTER_MS };
  test('locks after a minute away', () => {
    expect(shouldLock(base)).toBe(true);
    expect(shouldLock({ ...base, now: 1_000 + LOCK_AFTER_MS - 1 })).toBe(false);
  });
  test('never when off, during a call, or when the app never left', () => {
    expect(shouldLock({ ...base, enabled: false })).toBe(false);
    expect(shouldLock({ ...base, inCall: true })).toBe(false);
    expect(shouldLock({ ...base, leftAt: null })).toBe(false);
  });
  test('the prompt waits while a call fills the screen, and comes when it no longer does', () => {
    expect(shouldAsk({ locked: true, callOnTop: true, active: true })).toBe(false);
    expect(shouldAsk({ locked: true, callOnTop: false, active: true })).toBe(true);
    expect(shouldAsk({ locked: true, callOnTop: false, active: false })).toBe(false);
    expect(shouldAsk({ locked: false, callOnTop: false, active: true })).toBe(false);
  });
});
