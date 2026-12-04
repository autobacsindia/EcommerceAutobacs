import { classifyTokenError, describePush, pushStatus } from '../src/push/status';

describe('push status store', () => {
  beforeEach(() => pushStatus.reset());
  test('notifies listeners only on a real change', () => {
    const seen: string[] = [];
    const stop = pushStatus.subscribe((s) => seen.push(s));
    pushStatus.set('ready');
    pushStatus.set('ready');
    pushStatus.set('offline');
    stop();
    pushStatus.set('off');
    expect(seen).toEqual(['ready', 'offline']);
    expect(pushStatus.get()).toBe('off');
  });
});

describe('classifyTokenError (degrade cleanly without Firebase)', () => {
  test('missing Firebase / APNs set-up = this build has no push service', () => {
    for (const m of [
      'Default FirebaseApp is not initialized in this process in.autobacs.workspace',
      'Make sure to complete the guide at https://docs.expo.dev/push-notifications/fcm-credentials/ FCM',
      'no valid "aps-environment" entitlement string found for application',
    ]) expect(classifyTokenError(new Error(m))).toBe('no-service');
  });
  test('anything else is treated as a network hiccup (retried later)', () => {
    expect(classifyTokenError(new Error('Network request failed'))).toBe('offline');
    expect(classifyTokenError(undefined)).toBe('offline');
  });
});

describe('describePush', () => {
  test('only ready / offline count as on', () => {
    expect(describePush('ready').on).toBe(true);
    expect(describePush('offline').on).toBe(true);
    for (const s of ['no-service', 'unsupported', 'off', 'unknown'] as const) expect(describePush(s).on).toBe(false);
  });
});
