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
  mockGet.mockResolvedValue({ flags: { 'clock-in': false, leave: true }, version: 3 });
  expect(await fetchFeatureFlags()).toEqual({ 'clock-in': false, leave: true });
  expect(mockGet).toHaveBeenCalledWith('/features/rv-team');
  expect(FEATURE_APP).toBe('rv-team');
  await flush();
  expect(JSON.parse(mockStore['ff.rv-team'])).toEqual({ 'clock-in': false, leave: true });
});

it('a degraded answer is used but not remembered', async () => {
  mockGet.mockResolvedValue({ flags: { 'clock-in': true }, version: 0, degraded: true });
  expect(await fetchFeatureFlags()).toEqual({ 'clock-in': true });
  await flush();
  expect(mockStore['ff.rv-team']).toBeUndefined();
});

it('offline or signed out → null, never a throw', async () => {
  mockGet.mockRejectedValue(new Error('Network request failed'));
  await expect(fetchFeatureFlags()).resolves.toBeNull();
  mockGet.mockResolvedValue({ success: false });
  await expect(fetchFeatureFlags()).resolves.toBeNull();
});
