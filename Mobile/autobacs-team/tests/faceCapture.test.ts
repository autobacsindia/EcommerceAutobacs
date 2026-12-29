import { CAMERA_FAILED, createCameraGate, recentFixIsEnough, RECENT_FIX_MAX_ACCURACY_M } from '../src/punch/faceCapture';
import type { WorkSite } from '../src/api/types';

const office: WorkSite = { id: 'w1', name: 'Main showroom', lat: 9.9816, lng: 76.2999, radiusM: 150 };
const at = (dLat: number, accuracyM: number | null = 10, mocked = false) => ({ lat: office.lat + dLat, lng: office.lng, accuracyM, mocked });
const rules = { sites: [office], anywhereAllowed: false, maxAccuracyM: 100 };

describe('using the location the phone read a moment ago', () => {
  test('precise and inside a work site → used, no waiting for the GPS', () => {
    expect(recentFixIsEnough(at(0.001), rules)).toBe(true);
  });
  test('outside the site → read again, so an old reading never refuses anybody', () => {
    expect(recentFixIsEnough(at(0.003), rules)).toBe(false);
  });
  test('rough or unknown accuracy → read again', () => {
    expect(recentFixIsEnough(at(0, RECENT_FIX_MAX_ACCURACY_M + 1), rules)).toBe(false);
    expect(recentFixIsEnough(at(0, null), rules)).toBe(false);
  });
  test("HR's own accuracy limit still applies when it is stricter", () => {
    expect(recentFixIsEnough(at(0, 30), { ...rules, maxAccuracyM: 20 })).toBe(false);
  });
  test('a fake-location app is never short-cut, even for someone allowed anywhere', () => {
    expect(recentFixIsEnough(at(0, 5, true), rules)).toBe(false);
    expect(recentFixIsEnough(at(0, 5, true), { ...rules, anywhereAllowed: true })).toBe(false);
  });
  test('field staff and home days: any precise reading; no site set: read again', () => {
    expect(recentFixIsEnough(at(5), { ...rules, anywhereAllowed: true })).toBe(true);
    expect(recentFixIsEnough(at(0), { ...rules, sites: [] })).toBe(false);
  });
});

describe('waiting for the camera', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const watch = (p: Promise<void>) => {
    const s = { done: false, error: '' };
    p.then(() => (s.done = true), (e: Error) => (s.error = e.message));
    return s;
  };

  test('the photo comes the settle time after the camera opened, not after the wait began', async () => {
    const gate = createCameraGate();
    const s = watch(gate.settled(900));
    await jest.advanceTimersByTimeAsync(5000);
    expect(s.done).toBe(false);
    gate.open();
    await jest.advanceTimersByTimeAsync(899);
    expect(s.done).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(s.done).toBe(true);
  });

  test('a camera that settled while the check was on its way costs no more time', async () => {
    const gate = createCameraGate();
    gate.open();
    await jest.advanceTimersByTimeAsync(2000);
    const s = watch(gate.settled(900));
    await jest.advanceTimersByTimeAsync(0);
    expect(s.done).toBe(true);
  });

  test('Try again waits for the camera to open anew', async () => {
    const gate = createCameraGate();
    gate.open();
    await jest.advanceTimersByTimeAsync(2000);
    gate.reset();
    const s = watch(gate.settled(900));
    await jest.advanceTimersByTimeAsync(3000);
    expect(s.done).toBe(false);
    gate.open();
    await jest.advanceTimersByTimeAsync(900);
    expect(s.done).toBe(true);
  });

  test('a camera that never opens ends in words, not a screen that waits for ever; the next try can work', async () => {
    const gate = createCameraGate();
    const s = watch(gate.settled(900, 12_000));
    await jest.advanceTimersByTimeAsync(12_000);
    expect(s.error).toBe(CAMERA_FAILED);
    gate.reset();
    gate.open();
    const again = watch(gate.settled(900));
    await jest.advanceTimersByTimeAsync(900);
    expect(again.done).toBe(true);
  });

  test('a camera used by another app says so at once', async () => {
    const gate = createCameraGate();
    const s = watch(gate.settled(900));
    gate.fail(CAMERA_FAILED);
    await jest.advanceTimersByTimeAsync(0);
    expect(s.error).toBe(CAMERA_FAILED);
  });
});
