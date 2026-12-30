/**
 * The native call pieces (modules/rv-calls, 1.9.0 on) and the installs without them.
 * The same JavaScript is sent over the air to 1.8.0, 1.7.2 and 1.7.1, so there it
 * must load, do nothing, and register the phone with exactly the request it always sent.
 */

type Native = Record<string, jest.Mock>;
const put = jest.fn(async () => ({}));

/** Loads the app's code as it runs on an Android install with, or without, the native module. */
function install(native: Native | null, os: 'android' | 'ios' = 'android') {
  jest.resetModules();
  put.mockClear();
  const registerHeadlessTask = jest.fn();
  jest.doMock('react-native', () => ({
    Platform: { OS: os }, AppRegistry: { registerHeadlessTask }, Linking: {}, AppState: {}, NativeModules: {},
  }));
  jest.doMock('expo', () => ({ requireOptionalNativeModule: (name: string) => (name === 'RvCalls' ? native : null) }));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const calls = require('../src/calls/nativeCalls') as typeof import('../src/calls/nativeCalls');
  return { calls, registerHeadlessTask };
}

const module190 = (): Native => ({
  configure: jest.fn(), takeAnswer: jest.fn(() => 'a'.repeat(24)), isOverLock: jest.fn(() => true), leaveLock: jest.fn(async () => {}),
  stopRing: jest.fn(), showCall: jest.fn(async () => true), beat: jest.fn(), endCall: jest.fn(async () => {}),
  fullScreen: jest.fn(() => 'off'), openFullScreenSettings: jest.fn(async () => {}), addListener: jest.fn(() => ({ remove: jest.fn() })),
});

describe('1.8.0 and older (no native half)', () => {
  test('everything loads and does nothing', () => {
    const { calls, registerHeadlessTask } = install(null);
    expect(calls.hasNativeCalls).toBe(false);
    expect(registerHeadlessTask).not.toHaveBeenCalled();
    calls.setNativeCallServer('https://x');
    calls.stopNativeRing('a'.repeat(24));
    calls.showNativeCall('Asha', true, null);
    calls.beatNativeCall();
    calls.endNativeCall();
    calls.leaveLock();
    calls.openFullScreenCallSettings();
    expect(calls.takeNativeAnswer()).toBeNull();
    expect(calls.isOverLock()).toBe(false); // so the app's screens are always drawn
    expect(calls.fullScreenCalls()).toBe('none'); // so Settings shows no button for it
    const off = calls.onNativeCall('ring', () => { throw new Error('never'); });
    expect(() => off()).not.toThrow();
  });

  test('iPhone never looks for it', () => {
    expect(install(module190(), 'ios').calls.hasNativeCalls).toBe(false);
  });
});

describe('1.9.0', () => {
  test('uses the native half, and keeps the timers task registered for it', () => {
    const native = module190();
    const { calls, registerHeadlessTask } = install(native);
    expect(calls.hasNativeCalls).toBe(true);
    expect(registerHeadlessTask).toHaveBeenCalledWith('RvCall', expect.any(Function));
    calls.showNativeCall('Asha', false, null);
    calls.showNativeCall('Asha', false, 123);
    expect(native.showCall.mock.calls).toEqual([['Asha', false, 0], ['Asha', false, 123]]);
    expect(calls.isOverLock()).toBe(true);
    expect(calls.fullScreenCalls()).toBe('off');
  });

  test('a native failure never breaks the call', async () => {
    const native = module190();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    for (const k of Object.keys(native)) native[k].mockImplementation(() => { throw new Error('native'); });
    native.showCall.mockImplementation(async () => { throw new Error('native'); });
    const { calls } = install(native);
    expect(() => calls.beatNativeCall()).not.toThrow();
    expect(() => calls.showNativeCall('Asha', false, 1)).not.toThrow();
    expect(calls.takeNativeAnswer()).toBeNull();
    expect(calls.isOverLock()).toBe(false);
    await Promise.resolve();
    warn.mockRestore();
  });

  test('only the event asked for is passed on', () => {
    const native = module190();
    const { calls } = install(native);
    const hangup = jest.fn();
    calls.onNativeCall('hangup', hangup);
    const send = (native.addListener.mock.calls as unknown as [string, (e: object) => void][])[0][1];
    send({ what: 'ring' });
    expect(hangup).not.toHaveBeenCalled();
    send({ what: 'hangup' });
    expect(hangup).toHaveBeenCalledTimes(1);
  });
});

test('an older install registers its phone with the same request as before', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createChatApi } = require('../src/api/chat') as typeof import('../src/api/chat');
  const api = createChatApi({ put } as never, (() => null) as never);
  await api.registerPush('T', 'android');
  await api.registerPush('T', 'android', true);
  expect(put.mock.calls).toEqual([
    ['/chat/push-token', { token: 'T', platform: 'android' }],
    ['/chat/push-token', { token: 'T', platform: 'android', callRing: true }],
  ]);
});

test('the permissions the module adds are these and no others', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readFileSync } = require('fs') as { readFileSync(path: string, enc: 'utf8'): string }; // jest runs in the app's folder
  const xml = readFileSync('modules/rv-calls/android/src/main/AndroidManifest.xml', 'utf8');
  const asked = [...xml.matchAll(/uses-permission android:name="android\.permission\.(\w+)"/g)].map((m) => m[1]).sort();
  expect(asked).toEqual(['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_CAMERA', 'FOREGROUND_SERVICE_MICROPHONE', 'USE_FULL_SCREEN_INTENT', 'WAKE_LOCK']);
  // Nothing outside the app may open the call screen or decline for someone.
  expect(xml).not.toContain('android:exported="true"');
  const app = JSON.parse(readFileSync('app.json', 'utf8'));
  expect(app.expo.android.blockedPermissions).toContain('android.permission.SYSTEM_ALERT_WINDOW');
});

test('"the ring is over" stops the ringing only, never the call just answered on this phone', () => {
  // The server tells every phone of the person called, the one that answered included.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readFileSync } = require('fs') as { readFileSync(path: string, enc: 'utf8'): string };
  const read = (f: string) => readFileSync(`modules/rv-calls/android/src/main/java/com/autobacs/rvcalls/${f}.kt`, 'utf8');
  const over = read('RvMessagingService').match(/"call_over" -> \{([\s\S]*?)\n {8}\}/)?.[1] ?? '';
  expect(over.trim().split('\n').map((l) => l.trim())).toEqual(['Ringer.stop(this, data.optString("callId"))', 'true']);
  const stop = read('Ringer').match(/fun stop\(ctx: Context, callId: String\?\) \{([\s\S]*?)\n {2}\}/)?.[1] ?? '';
  expect(stop).toContain('cancel(NOTIFICATION)');
  expect(stop).toContain('closeUnlessAnswering()');
  expect(stop).not.toMatch(/CallService|leaveLock|send\(/);
});
