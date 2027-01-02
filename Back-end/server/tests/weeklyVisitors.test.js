import { jest } from '@jest/globals';
import { generateKeyPairSync } from 'crypto';

const save = jest.fn();
jest.unstable_mockModule('../repositories/weeklyVisitorsRepository.js', () => ({ readWeeklyVisitors: jest.fn(), saveWeeklyVisitors: save }));
const { updateWeeklyVisitors, weeklyVisitorsEnabled } = await import('../services/presence/weeklyVisitors.js');
const { accessToken, readServiceAccount, resetGoogleSheetsToken } = await import('../services/googleSheetsClient.js');

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
const scopeOf = (init) => JSON.parse(Buffer.from(new URLSearchParams(init.body).get('assertion').split('.')[1], 'base64url')).scope;
const realFetch = global.fetch;
let report;

beforeEach(() => {
  save.mockReset();
  resetGoogleSheetsToken();
  process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'robot@test.example', private_key: privateKey });
  process.env.GA4_PROPERTY_ID = '123456789';
  report = reply(200, { rows: [{ metricValues: [{ value: '11842' }] }] });
  global.fetch = jest.fn(async (url, init) => (String(url).includes('/token') ? reply(200, { access_token: `for ${scopeOf(init)}`, expires_in: 3600 }) : report));
});
afterAll(() => {
  global.fetch = realFetch;
  delete process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON;
  delete process.env.GA4_PROPERTY_ID;
});

test('asks for the 7 full days up to yesterday in India, view only, and saves the answer', async () => {
  // 2 January 00:30 in India is still 1 January in UTC.
  await updateWeeklyVisitors(Date.parse('2027-01-01T19:00:00Z'));
  const [url, init] = global.fetch.mock.calls.at(-1);
  expect(url).toBe('https://analyticsdata.googleapis.com/v1beta/properties/123456789:runReport');
  expect(JSON.parse(init.body)).toEqual({ dateRanges: [{ startDate: '2026-12-26', endDate: '2027-01-01' }], metrics: [{ name: 'activeUsers' }] });
  expect(init.headers.Authorization).toBe('Bearer for https://www.googleapis.com/auth/analytics.readonly');
  expect(save).toHaveBeenCalledWith({ people: 11842, throughDay: '2027-01-01' });
});

test('the sheet and Analytics never share a token', async () => {
  await updateWeeklyVisitors();
  expect(await accessToken(readServiceAccount())).toBe('for https://www.googleapis.com/auth/spreadsheets');
});

test.each([
  ['no permission', () => reply(403, {})],
  ['no rows', () => reply(200, {})],
  ['zero', () => reply(200, { rows: [{ metricValues: [{ value: '0' }] }] })],
])('%s: nothing saved, so the last figure stays', async (_, answer) => {
  report = answer();
  await expect(updateWeeklyVisitors()).rejects.toThrow();
  expect(save).not.toHaveBeenCalled();
});

test('off without the property id; the "G-" id is refused', async () => {
  process.env.GA4_PROPERTY_ID = 'G-ABC1234567';
  await expect(updateWeeklyVisitors()).rejects.toThrow(/numeric/);
  process.env.GA4_PROPERTY_ID = '';
  expect(weeklyVisitorsEnabled()).toBe(false);
  expect(await updateWeeklyVisitors()).toBeNull();
  expect(global.fetch).not.toHaveBeenCalled();
});
