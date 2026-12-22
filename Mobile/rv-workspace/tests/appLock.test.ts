import {
  _resetTrips, cannotTurnOn, LOCK_AFTER_MS, onTrip, shouldLock, TRIP_LOCK_AFTER_MS, TRIP_START_MS, tripNow, unlockStep,
} from '../src/settings/lockRules';
import { DEFAULT_PREFS, parsePrefs, serializePrefs } from '../src/settings/prefs';

const at = 1_000_000;
const back = (ms: number, trip = false, o = {}) => shouldLock({ enabled: true, away: { leftAt: at, trip }, now: at + ms, ...o });

describe('when the app locks', () => {
  test('after a minute away, not after a quick look elsewhere', () => {
    expect(back(LOCK_AFTER_MS - 1)).toBe(false);
    expect(back(LOCK_AFTER_MS)).toBe(true);
  });
  test('never when switched off, exempt, or the app was not left', () => {
    expect(back(3_600_000, false, { enabled: false })).toBe(false);
    expect(back(3_600_000, false, { exempt: true })).toBe(false);
    expect(shouldLock({ enabled: true, away: null, now: at })).toBe(false);
  });
  test('the camera, a file picker or the share sheet get ten minutes', () => {
    expect(back(5 * 60_000, true)).toBe(false);
    expect(back(TRIP_LOCK_AFTER_MS, true)).toBe(true);
  });
  test('a clock turned back while away locks', () => {
    expect(back(-5000)).toBe(true);
  });
});

describe('trips out of the app', () => {
  beforeEach(_resetTrips);
  test('counts while the picker is open and just after it starts, then stops', async () => {
    expect(tripNow()).toBe(false);
    let close: (v: string) => void = () => undefined;
    const picked = onTrip(() => new Promise<string>((r) => { close = r; }));
    expect(tripNow(Date.now() + 3_600_000)).toBe(true); // still open
    close('photo');
    await expect(picked).resolves.toBe('photo');
    expect(tripNow()).toBe(true); // the share sheet answers before the app is left
    expect(tripNow(Date.now() + TRIP_START_MS + 1)).toBe(false);
  });
  test('a picker that fails still ends the trip, and the error reaches the caller', async () => {
    await expect(onTrip(async () => { throw new Error('no camera'); })).rejects.toThrow('no camera');
    expect(tripNow(Date.now() + TRIP_START_MS + 1)).toBe(false);
  });
});

describe('a phone with no screen lock', () => {
  test('cannot turn it on, and is told why', () => {
    expect(cannotTurnOn('none')).toMatch(/no fingerprint, face or screen lock/);
    expect(cannotTurnOn('missing')).toMatch(/newest version/);
    expect(cannotTurnOn('unknown')).toMatch(/try again/);
    expect(cannotTurnOn('ready')).toBeNull();
  });
  test('screen lock removed later: opens and turns the setting off; a failed check does not', () => {
    expect(unlockStep('none')).toBe('open_and_turn_off');
    expect(unlockStep('ready')).toBe('ask');
    expect(unlockStep('unknown')).toBe('ask');
  });
});

test('the setting is off by default, for settings saved by an older version too', () => {
  expect(DEFAULT_PREFS.appLock).toBe(false);
  expect(parsePrefs(JSON.stringify({ theme: 'dark' })).appLock).toBe(false);
  expect(parsePrefs(serializePrefs({ ...DEFAULT_PREFS, appLock: true })).appLock).toBe(true);
});
