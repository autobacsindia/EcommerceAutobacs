/**
 * Crash reports (src/lib/crashReports.ts): what leaves the phone, and that reporting
 * can never cause a second problem. One copy of the file is tested here; the last
 * test checks the other four apps carry the same file.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
const { readFileSync } = require('fs') as { readFileSync(path: string, enc: string): string };
/** jest runs from the app's own folder; the other apps sit beside it. */
const mobile = '../';

const mockStore = new Map<string, string>();
let mockStoreBroken = false;
jest.mock('expo-secure-store', () => ({
  setItem: (k: string, v: string) => {
    if (mockStoreBroken) throw new Error('keychain locked');
    mockStore.set(k, v);
  },
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  deleteItemAsync: async (k: string) => {
    if (mockStoreBroken) throw new Error('keychain locked');
    mockStore.delete(k);
  },
}));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '1.6.0', extra: { apiUrl: 'https://api.test/api/v1' } }, manifest2: { id: 'ab12cd34-0000' } },
}));

type Mod = typeof import('../src/lib/crashReports');
type Handler = (error: unknown, isFatal?: boolean) => void;
type Globals = {
  __DEV__: boolean;
  ErrorUtils: { getGlobalHandler(): Handler; setGlobalHandler(h: Handler): void };
  HermesInternal: unknown;
  fetch: jest.Mock;
};
const g = globalThis as unknown as Globals;
const realUtils = g.ErrorUtils;
const realFetch = g.fetch;

let handler: Handler;
let before: jest.Mock;
let onUnhandled: ((id: number, error: unknown) => void) | undefined;

/** A fresh launch of the app. Saved data stays, like on a phone. */
function launch(dev = false): Mod {
  before = jest.fn();
  handler = before;
  onUnhandled = undefined;
  g.ErrorUtils = { getGlobalHandler: () => handler, setGlobalHandler: (h) => { handler = h; } };
  g.HermesInternal = {
    hasPromise: () => true,
    enablePromiseRejectionTracker: (o: { onUnhandled: typeof onUnhandled }) => { onUnhandled = o.onUnhandled; },
  };
  let mod!: Mod;
  jest.isolateModules(() => { mod = require('../src/lib/crashReports'); });
  g.__DEV__ = dev;
  mod.installCrashReports('rv-chats');
  return mod;
}
const settle = () => new Promise((r) => setTimeout(r, 10));
const sentBodies = () => g.fetch.mock.calls.map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  mockStore.clear();
  mockStoreBroken = false;
  g.fetch = jest.fn(async () => ({ status: 204 }));
});
afterEach(() => { g.__DEV__ = true; });
afterAll(() => { g.ErrorUtils = realUtils; g.fetch = realFetch; delete (g as Partial<Globals>).HermesInternal; });

test('sends an uncaught error with app name and version, no login, and still runs the old handler', async () => {
  launch();
  const err = new TypeError("Cannot read property 'id' of undefined");
  handler(err, false);
  await settle();
  const [url, init] = g.fetch.mock.calls[0];
  expect(url).toBe('https://api.test/api/v1/client-errors');
  expect(init.credentials).toBe('omit');
  expect(Object.keys(init.headers).sort()).toEqual(['Content-Type', 'User-Agent']);
  expect(sentBodies()[0]).toMatchObject({
    feature: 'app', step: 'rv-chats: uncaught', name: 'TypeError',
    message: "Cannot read property 'id' of undefined", url: '/app/rv-chats', release: '1.6.0-ab12cd34',
    context: { app: 'rv-chats', version: '1.6.0' },
  });
  expect(before).toHaveBeenCalledWith(err, false);
});

test('personal data and typed text never leave the phone, in the message or the stack', () => {
  const { buildReport } = launch();
  const err = new Error('Bad row "hello are you coming today" for ravi@mail.com +91 98765 43210 token abcdef0123456789abcdef0123 https://x.test/a?otp=1234');
  err.stack = `${err.name}: ${err.message}\n    at openChat (address at index.android.bundle:1:234567)`;
  const text = JSON.stringify(buildReport(err, 'uncaught'));
  expect(text).not.toMatch(/hello|coming|ravi|98765|43210|abcdef0123|otp/);
  expect(text).toContain('openChat');
});

test('the same error is sent once, and at most 10 different ones per launch', async () => {
  launch();
  for (let i = 0; i < 5; i += 1) handler(new Error('same'), false);
  await settle();
  expect(g.fetch).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 30; i += 1) handler(new Error(`different ${String.fromCharCode(97 + i)}`), false);
  await settle();
  expect(g.fetch).toHaveBeenCalledTimes(10);
});

test('a crash that closes the app is saved, then sent once on the next launch', async () => {
  launch();
  handler(new Error('boom'), true);
  await settle();
  expect(g.fetch).not.toHaveBeenCalled();
  expect(before).toHaveBeenCalled();

  launch();
  await settle();
  expect(sentBodies()).toHaveLength(1);
  expect(sentBodies()[0]).toMatchObject({ step: 'rv-chats: crash', message: 'boom' });

  launch();
  await settle();
  expect(g.fetch).toHaveBeenCalledTimes(1);
});

test('no connection: kept for the next launch, and given up after a few tries', async () => {
  g.fetch = jest.fn(async () => { throw new TypeError('Network request failed'); });
  launch();
  handler(new Error('boom'), true);
  for (let i = 0; i < 6; i += 1) {
    launch();
    await settle();
  }
  expect(g.fetch).toHaveBeenCalledTimes(3);
  expect(mockStore.size).toBe(0);
});

test('a failing report is not reported, and broken storage does not throw or resend', async () => {
  mockStoreBroken = true;
  g.fetch = jest.fn(async () => { throw new Error('server down'); });
  launch();
  expect(() => handler(new Error('boom'), true)).not.toThrow();
  handler(new Error('other'), false);
  await settle();
  expect(g.fetch).toHaveBeenCalledTimes(1);

  // A saved report that cannot be deleted is not sent, or it would go out on every launch.
  mockStore.set('crash.pending', JSON.stringify({ tries: 1, report: {} }));
  launch();
  await settle();
  expect(g.fetch).toHaveBeenCalledTimes(1);
});

test('a damaged saved report is dropped', async () => {
  mockStore.set('crash.pending', '{not json');
  launch();
  await settle();
  expect(g.fetch).not.toHaveBeenCalled();
  expect(mockStore.size).toBe(0);
});

test('unhandled promises are reported, except refused requests and lost connections', async () => {
  launch();
  onUnhandled!(1, Object.assign(new Error('Order not found for Ravi'), { name: 'ApiError' }));
  onUnhandled!(2, new TypeError('Network request failed'));
  await settle();
  expect(g.fetch).not.toHaveBeenCalled();
  onUnhandled!(3, new Error('real bug'));
  onUnhandled!(4, undefined);
  await settle();
  expect(sentBodies().map((b) => b.message)).toEqual(['real bug', 'No message']);
});

test('nothing is installed or sent in development', async () => {
  mockStore.set('crash.pending', JSON.stringify({ tries: 1, report: {} }));
  const mod = launch(true);
  expect(handler).toBe(before);
  mod.reportCrash(new Error('x'), 'screen-crash');
  await settle();
  expect(g.fetch).not.toHaveBeenCalled();
});

test('all five apps carry the same file and start it under their own name', () => {
  const mine = readFileSync(`${mobile}rv-chats/src/lib/crashReports.ts`, 'utf8');
  for (const app of ['roavion', 'rv-chats', 'rv-workspace', 'autobacs-team', 'autobacs-partner']) {
    expect(readFileSync(`${mobile}${app}/src/lib/crashReports.ts`, 'utf8')).toBe(mine);
    expect(readFileSync(`${mobile}${app}/app/_layout.tsx`, 'utf8')).toContain(`installCrashReports('${app}')`);
  }
});
