/**
 * Call recordings in the app: the player's rules, the request it makes, and the
 * guard that keeps installs without the audio part (1.5.0, 1.4.0, 1.3.2 get this
 * JavaScript over the air) from crashing.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { OFFLINE_MESSAGE, SIGNED_OUT_MESSAGE, TIMEOUT_MESSAGE } from '../src/api/http';
import { createGtmApi } from '../src/api/gtm';
import {
  createRuns, formatClock, LOAD_FAILED, nextStep, prepareRecording, probeRecording, recordingPath, seekTarget, skipTarget,
  type Probe,
} from '../src/lib/recording';

const ROOT = join(__dirname, '..');

describe('times and seeking', () => {
  test('clock', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(5.9)).toBe('0:05');
    expect(formatClock(245)).toBe('4:05');
    expect(formatClock(3723)).toBe('1:02:03');
    expect(formatClock(Number.NaN)).toBe('0:00');
    expect(formatClock(-3)).toBe('0:00');
  });
  test('a tap on the bar stays inside the recording', () => {
    expect(seekTarget(0.5, 200)).toBe(100);
    expect(seekTarget(1.4, 200)).toBe(200);
    expect(seekTarget(-1, 200)).toBe(0);
    expect(seekTarget(0.5, 0)).toBe(0); // length not known yet
  });
  test('back and forward 10 s stay inside the recording', () => {
    expect(skipTarget(5, -10, 200)).toBe(0);
    expect(skipTarget(195, 10, 200)).toBe(200);
    expect(skipTarget(50, 10, 200)).toBe(60);
  });
});

describe('what the player does on a status update', () => {
  const s = (o: Partial<{ playing: boolean; isLoaded: boolean; isBuffering: boolean; didJustFinish: boolean }> = {}) => ({
    playing: false, isLoaded: true, isBuffering: false, didJustFinish: false, ...o,
  });
  test('after a phone call it does not start again by itself', () => {
    expect(nextStep(s({ playing: true }), false, true)).toBe('pause');
  });
  test('stopped while asked to play = interrupted (a call, the app left)', () => {
    expect(nextStep(s(), true, true)).toBe('interrupted');
  });
  test('starting up, loading or buffering is not an interruption', () => {
    expect(nextStep(s(), true, false)).toBe('none');
    expect(nextStep(s({ isLoaded: false }), true, true)).toBe('none');
    expect(nextStep(s({ isBuffering: true }), true, true)).toBe('none');
  });
  test('the end goes back to the start', () => {
    expect(nextStep(s({ didJustFinish: true }), true, true)).toBe('finished');
  });
  test('playing as asked, paused as asked: nothing to do', () => {
    expect(nextStep(s({ playing: true }), true, true)).toBe('none');
    expect(nextStep(s(), false, true)).toBe('none');
  });
});

describe('asking the server first', () => {
  const res = (status: number, body?: unknown) => ({
    ok: status >= 200 && status < 300, status,
    json: async () => { if (body === undefined) throw new Error('not json'); return body; },
  });
  test('sends the sign-in as a header with a one-byte Range; nothing in the address', async () => {
    const fetchFn = jest.fn(async () => res(206));
    const out = await probeRecording(fetchFn, 'https://api.test/api/v1/staff/calls/c1/recording', { Authorization: 'Bearer t0k' });
    expect(out).toEqual({ ok: true });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).not.toMatch(/t0k|token|auth/i);
    expect(init.headers).toMatchObject({ Authorization: 'Bearer t0k', Range: 'bytes=0-0' });
  });
  test('a refusal shows the server\'s own words', async () => {
    const out = await probeRecording(async () => res(403, { success: false, message: 'Only the GTM head can hear this call' }), 'u', {});
    expect(out).toEqual({ ok: false, status: 403, message: 'Only the GTM head can hear this call' });
  });
  test('signed out, server trouble, no message: plain wording', async () => {
    expect(await probeRecording(async () => res(401, { message: 'x' }), 'u', {})).toMatchObject({ status: 401, message: SIGNED_OUT_MESSAGE });
    expect(await probeRecording(async () => res(502, { message: 'Exotel said 500' }), 'u', {})).toMatchObject({ message: LOAD_FAILED });
    expect(await probeRecording(async () => res(404), 'u', {})).toMatchObject({ message: LOAD_FAILED });
  });
  test('no network, or too slow', async () => {
    expect(await probeRecording(async () => { throw new TypeError('Network request failed'); }, 'u', {})).toMatchObject({ status: 0, message: OFFLINE_MESSAGE });
    const slow = (_u: string, init: { signal?: AbortSignal }) => new Promise<never>((_r, reject) => {
      init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
    expect(await probeRecording(slow, 'u', {}, 10)).toMatchObject({ message: TIMEOUT_MESSAGE });
  });
});

test('the recording address is the API host, with the token only in the header', async () => {
  const http = { authHeader: async () => ({ 'X-Client': 'rv-workspace', Authorization: 'Bearer abc' }) } as never;
  const api = createGtmApi(http, { baseUrl: 'https://api.autobacsindia.com/api/v1' });
  const src = await api.recordingSource('c/1');
  expect(src.uri).toBe('https://api.autobacsindia.com/api/v1/staff/calls/c%2F1/recording');
  expect(src.uri).not.toContain('abc');
  expect(src.headers.Authorization).toBe('Bearer abc');
  expect(recordingPath('x')).toBe('/api/v1/staff/calls/x/recording');
});

describe('installs without the audio part (over-the-air to 1.5.0 and older)', () => {
  afterEach(() => { jest.resetModules(); jest.dontMock('expo'); jest.dontMock('expo-audio'); });

  test('the guard says "not here" and never loads expo-audio', () => {
    jest.doMock('expo', () => ({ requireOptionalNativeModule: () => null }));
    jest.doMock('expo-audio', () => { throw new Error('native module ExpoAudio not found'); });
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { audio } = require('../src/calls/audio') as typeof import('../src/calls/audio');
      expect(audio()).toBeNull();
    });
  });

  test('a broken native part is "not here" too, not a crash', () => {
    jest.doMock('expo', () => ({ requireOptionalNativeModule: () => ({}) }));
    jest.doMock('expo-audio', () => { throw new Error('boom'); });
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { audio } = require('../src/calls/audio') as typeof import('../src/calls/audio');
      expect(audio()).toBeNull();
    });
  });

  test('with the audio part, it is loaded', () => {
    const fake = { createAudioPlayer: jest.fn() };
    jest.doMock('expo', () => ({ requireOptionalNativeModule: (n: string) => (n === 'ExpoAudio' ? {} : null) }));
    jest.doMock('expo-audio', () => fake);
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { audio } = require('../src/calls/audio') as typeof import('../src/calls/audio');
      expect(audio()).toBe(fake);
    });
  });

  test('nothing imports expo-audio at the top; only the guard loads it', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|js|jsx)$/.test(name)) files.push(p);
      }
    };
    walk(join(ROOT, 'app'));
    walk(join(ROOT, 'src'));
    const offenders = files.filter((f) => {
      const code = readFileSync(f, 'utf8');
      const value = /(^|\n)\s*import\s+(?!type\b)[^;]*from\s+['"]expo-audio['"]|(^|\n)\s*import\s+['"]expo-audio['"]|export\s+[^;]*from\s+['"]expo-audio['"]/.test(code);
      const required = /require\(\s*['"]expo-audio['"]\s*\)/.test(code) && !f.endsWith(join('src', 'calls', 'audio.ts'));
      return value || required;
    });
    expect(offenders).toEqual([]);
  });
});

describe('one recording at a time', () => {
  test('starting another stops the first; sign-out stops all', () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const m = require('../src/calls/audio') as typeof import('../src/calls/audio');
      const a = { stop: jest.fn() };
      const b = { stop: jest.fn() };
      m.claimPlayback(a);
      m.claimPlayback(a); // same one again: not stopped
      expect(a.stop).not.toHaveBeenCalled();
      m.claimPlayback(b);
      expect(a.stop).toHaveBeenCalledTimes(1);
      m.stopAllRecordings();
      expect(b.stop).toHaveBeenCalledTimes(1);
      m.stopAllRecordings();
      expect(b.stop).toHaveBeenCalledTimes(1);
      m.claimPlayback(a);
      m.releasePlayback(a);
      m.stopAllRecordings();
      expect(a.stop).toHaveBeenCalledTimes(1);
    });
  });
});

test('playback only: no microphone, no background playback, no new permission', () => {
  const app = JSON.parse(readFileSync(join(ROOT, 'app.json'), 'utf8')).expo;
  expect(app.version).toBe('1.6.0');
  expect(app.android.package).toBe('in.autobacs.workspace');
  expect(app.android.blockedPermissions).toEqual(expect.arrayContaining([
    'android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS',
  ]));
  expect(app.android.permissions).not.toContain('android.permission.FOREGROUND_SERVICE');
  const plugin = app.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-audio');
  expect(plugin?.[1]).toEqual({
    microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: false, enableBackgroundRecording: false,
  });
});

describe('leaving while it is still loading (a run that stop() cancelled)', () => {
  const src = { uri: 'https://api.test/api/v1/staff/calls/c1/recording', headers: { Authorization: 'Bearer t' } };
  const ok: Probe = { ok: true };
  const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const p = new Promise<T>((r, j) => { resolve = r; reject = j; }); return { p, resolve, reject }; };

  test('left while the server is being asked: never ready, so no player starts', async () => {
    const runs = createRuns();
    const run = runs.begin();
    const answer = deferred<Probe>();
    const out = prepareRecording({ source: async () => src, probe: () => answer.p, refresh: async () => undefined }, () => runs.live(run));
    await Promise.resolve();
    runs.cancel(); // useFocusEffect cleanup → stop()
    answer.resolve(ok);
    await expect(out).resolves.toEqual({ kind: 'cancelled' });
  });

  test('left while the address is being fetched: the server is not even asked', async () => {
    const runs = createRuns();
    const run = runs.begin();
    const source = deferred<typeof src>();
    const probe = jest.fn(async () => ok);
    const out = prepareRecording({ source: () => source.p, probe, refresh: async () => undefined }, () => runs.live(run));
    runs.cancel();
    source.resolve(src);
    await expect(out).resolves.toEqual({ kind: 'cancelled' });
    expect(probe).not.toHaveBeenCalled();
  });

  test('left during the sign-in refresh: cancelled, not asked again', async () => {
    const runs = createRuns();
    const run = runs.begin();
    const refresh = deferred<void>();
    const probe = jest.fn(async (): Promise<Probe> => ({ ok: false, status: 401, message: 'x' }));
    const out = prepareRecording({ source: async () => src, probe, refresh: () => refresh.p }, () => runs.live(run));
    await new Promise((r) => setTimeout(r, 0));
    runs.cancel();
    refresh.resolve();
    await expect(out).resolves.toEqual({ kind: 'cancelled' });
    expect(probe).toHaveBeenCalledTimes(1);
  });

  test('a failure after leaving shows no error either', async () => {
    const runs = createRuns();
    const run = runs.begin();
    const source = deferred<typeof src>();
    const out = prepareRecording({ source: () => source.p, probe: async () => ok, refresh: async () => undefined }, () => runs.live(run));
    runs.cancel();
    source.reject(new Error('offline'));
    await expect(out).resolves.toEqual({ kind: 'cancelled' });
  });

  test('a second press replaces the first run', () => {
    const runs = createRuns();
    const first = runs.begin();
    const second = runs.begin();
    expect(runs.live(first)).toBe(false);
    expect(runs.live(second)).toBe(true);
  });

  test('not cancelled: ready, refused with the server\'s words, or failed', async () => {
    const live = () => true;
    await expect(prepareRecording({ source: async () => src, probe: async () => ok, refresh: async () => undefined }, live)).resolves.toEqual({ kind: 'ready', src });
    await expect(prepareRecording({ source: async () => src, probe: async () => ({ ok: false, status: 403, message: 'No' }), refresh: async () => undefined }, live)).resolves.toEqual({ kind: 'refused', message: 'No' });
    await expect(prepareRecording({ source: async () => { throw new Error('x'); }, probe: async () => ok, refresh: async () => undefined }, live)).resolves.toEqual({ kind: 'failed' });
    const probe = jest.fn().mockResolvedValueOnce({ ok: false, status: 401, message: 'x' }).mockResolvedValueOnce(ok);
    const refresh = jest.fn(async () => undefined);
    await expect(prepareRecording({ source: async () => src, probe, refresh }, live)).resolves.toEqual({ kind: 'ready', src });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

test('the player checks the run after every wait (no start on a screen that was left)', () => {
  const code = readFileSync(join(ROOT, 'src', 'calls', 'RecordingPlayer.tsx'), 'utf8');
  expect(code).toMatch(/runs\.current\.cancel\(\)/);
  expect(code).toMatch(/prepareRecording\(/);
  expect(code).toMatch(/if \(prep\.kind === 'cancelled' \|\| !live\(\)\) return;/);
  expect(code).toMatch(/catch \{\n\s+if \(!live\(\)\) return;/);
  // stop() frees the native player at once (remove() alone waits for garbage collection).
  expect(code).toMatch(/p\.remove\(\);[\s\S]{0,300}p\.release\(\);/);
});
