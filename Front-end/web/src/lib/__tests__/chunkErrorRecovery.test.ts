import {
  AUTO_RELOAD_WINDOW_MS, chunkErrorWillRecover, isChunkLoadError, resetChunkRecovery, shouldAutoReload,
} from '../chunkErrorRecovery';

describe('isChunkLoadError', () => {
  it.each([
    [Object.assign(new Error('x'), { name: 'ChunkLoadError' })],
    [new Error('Loading chunk 23330 failed.\n(error: https://www.autobacsindia.com/_next/static/chunks/23330.js)')],
    [new Error('Loading CSS chunk 1234 failed.')],
    [new TypeError('Failed to fetch dynamically imported module: https://x/y.js')],
    [new TypeError('Importing a module script failed.')],
    // React's page-data stream cut off mid-load (home page, Android, Website errors 2026-11/12).
    [new Error('Connection closed.')],
  ])('recognises %p', (err) => {
    expect(isChunkLoadError(err)).toBe(true);
  });

  it.each([
    [new Error('Cannot read properties of undefined')], [null], ['Loading chunk 1 failed'], [{}],
    // Only React's exact message — not anything that mentions a connection.
    [new Error('Connection closed by payment gateway')], [new Error('WebSocket connection closed.')],
  ])(
    'does not treat %p as a chunk failure',
    (err) => {
      expect(isChunkLoadError(err)).toBe(false);
    },
  );
});

describe('shouldAutoReload', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('allows one reload, then refuses a second within the window (no reload loop)', () => {
    expect(shouldAutoReload(1_000_000)).toBe(true);
    expect(shouldAutoReload(1_000_000 + 5_000)).toBe(false);
  });

  it('allows another reload once the window has passed', () => {
    expect(shouldAutoReload(1_000_000)).toBe(true);
    expect(shouldAutoReload(1_000_000 + AUTO_RELOAD_WINDOW_MS + 1)).toBe(true);
  });

  it('never auto-reloads when storage is unavailable (cannot prove it is not looping)', () => {
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(shouldAutoReload()).toBe(false);
    spy.mockRestore();
  });
});

describe('chunkErrorWillRecover — what the Website errors reporter skips', () => {
  const chunk = () => Object.assign(new Error('Loading chunk 20595 failed.'), { name: 'ChunkLoadError' });
  beforeEach(() => { window.sessionStorage.clear(); resetChunkRecovery(); });

  it('a first chunk failure will be fixed by the reload (whether checked before or after the reload starts)', () => {
    expect(chunkErrorWillRecover(chunk(), 1_000_000)).toBe(true);
    expect(shouldAutoReload(1_000_000)).toBe(true);
    expect(chunkErrorWillRecover(chunk(), 1_000_000)).toBe(true);
  });

  it('a second failure right after the reload will NOT recover (the customer sees the error page)', () => {
    window.sessionStorage.setItem('chunk-reload-at', String(1_000_000));
    expect(chunkErrorWillRecover(chunk(), 1_000_000 + 2_000)).toBe(false);
  });

  it('an ordinary crash is never skipped', () => {
    expect(chunkErrorWillRecover(new Error('Cannot read properties of undefined'), 1_000_000)).toBe(false);
  });

  it('storage blocked → no auto-reload → not skipped', () => {
    const spy = jest.spyOn(window.sessionStorage.__proto__, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      expect(chunkErrorWillRecover(chunk(), 1_000_000)).toBe(false);
    } finally { spy.mockRestore(); }
  });
});
