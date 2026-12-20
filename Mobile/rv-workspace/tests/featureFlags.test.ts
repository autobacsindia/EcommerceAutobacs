/**
 * Feature switches on the phone (src/featureFlags.tsx): the server's answer is used
 * and remembered; a `degraded` answer (server database down) is used but not
 * remembered; a failed request never throws — features then count as on.
 */
import { FEATURE_APP, _resetFeatureFlags, fetchFeatureFlags } from '../src/featureFlags';

const mockGet = jest.fn();
jest.mock('../src/api/client', () => ({ http: { get: (...a: unknown[]) => mockGet(...a) } }));
const mockStore: Record<string, string> = {};
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockStore[k] ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => { mockStore[k] = v; }),
}));

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  mockGet.mockReset();
  for (const k of Object.keys(mockStore)) delete mockStore[k];
  _resetFeatureFlags();
});

it('asks this app\'s switches and remembers the answer', async () => {
  mockGet.mockResolvedValue({ flags: { 'sprocket': false, tasks: true }, version: 3 });
  expect(await fetchFeatureFlags()).toEqual({ 'sprocket': false, tasks: true });
  expect(mockGet).toHaveBeenCalledWith('/features/rv-workspace');
  expect(FEATURE_APP).toBe('rv-workspace');
  await flush();
  expect(JSON.parse(mockStore['ff.rv-workspace'])).toEqual({ 'sprocket': false, tasks: true });
});

it('a degraded answer is used but not remembered', async () => {
  mockGet.mockResolvedValue({ flags: { 'sprocket': true }, version: 0, degraded: true });
  expect(await fetchFeatureFlags()).toEqual({ 'sprocket': true });
  await flush();
  expect(mockStore['ff.rv-workspace']).toBeUndefined();
});

it('offline or signed out → null, never a throw', async () => {
  mockGet.mockRejectedValue(new Error('Network request failed'));
  await expect(fetchFeatureFlags()).resolves.toBeNull();
  mockGet.mockResolvedValue({ success: false });
  await expect(fetchFeatureFlags()).resolves.toBeNull();
});

describe('menu sections follow the switches', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { withoutSwitchedOff } = require('../src/lib/sections') as typeof import('../src/lib/sections');
  const s = (id: string, href: string) => ({ id, href }) as unknown as import('../src/lib/sections').Section;
  const all = [s('sprocket', '/sprocket'), s('paths', '/training/paths'), s('lessons', '/lessons'), s('orders', '/orders'), s('all', '/roav-points-all')];

  it('drops only sections whose switch is explicitly off', () => {
    expect(withoutSwitchedOff(all, { sprocket: false, training: false, 'roav-points': true }).map((x) => x.id)).toEqual(['orders', 'all']);
  });
  it('unknown switches keep everything', () => {
    expect(withoutSwitchedOff(all, undefined)).toHaveLength(5);
    expect(withoutSwitchedOff(all, {})).toHaveLength(5);
  });
});
