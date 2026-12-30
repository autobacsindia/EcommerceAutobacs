/** HR settings in the app: limits, what is sent, the site's place, and the real screens. */
import { render } from './fixtures/render';
import { createHrSetupApi, type HrSettings, type ShiftSetup, type SiteSetup } from '../src/api/hrSetup';
import { ApiError, type Http } from '../src/api/http';
import { parsePick } from '../src/lib/mapHtml';
import { monthExamples, monthForm, monthInput, placeFromText, settingsForm, settingsInput, shiftExamples, shiftForm, shiftInput, siteForm, siteInput, siteOnMap } from '../src/staff/hrSettings';
import HrSettingsScreen from '../app/staff/hr-settings';
import RulesScreen from '../app/staff/rules';
import SitesScreen from '../app/staff/sites';

const mockCaps = { isHr: true, canSeeToday: false, canApprove: {} };
const mockApi: Record<string, jest.Mock> = {};
jest.mock('../src/api', () => ({
  api: { capabilities: async () => mockCaps },
  hrSetupApi: new Proxy({}, { get: (_t, k: string) => (...a: unknown[]) => mockApi[k](...a) }),
  errorMessage: (e: Error) => e.message,
}));
jest.mock('../src/ui/SiteMap', () => ({ SiteMap: () => null }));

const settings: HrSettings = {
  maxFaceAttempts: 3, offlineMaxHours: 24, gpsMaxAccuracyM: 100, payday: 5, leaveHeadStep: true, includeIncentives: false,
  marksPerHalfDayLop: 3, punctualityBonusPaise: 50000, punctualityFullMaxMarks: 2, punctualityHalfMaxMarks: 4, rev: 7,
};
const shift: ShiftSetup = { id: 's/1', name: 'Showroom', start: '10:00', end: '19:00', weeklyOff: [0], graceMinutes: 10, absentBelowMinutes: 120, halfDayMinMinutes: 270, isDefault: true, active: true, rev: 2 };
const site: SiteSetup = { id: 'w/1', name: 'Showroom', address: 'Demo Road', lat: 9.98, lng: 76.3, radiusM: 150, active: true, rev: 3 };

beforeEach(() => {
  mockCaps.isHr = true;
  for (const k of Object.keys(mockApi)) delete mockApi[k];
  Object.assign(mockApi, {
    settings: jest.fn(async () => settings), saveSettings: jest.fn(async () => settings), shifts: jest.fn(async () => [shift]), saveShift: jest.fn(async () => shift),
    sites: jest.fn(async () => [site]), saveSite: jest.fn(async () => site), createSite: jest.fn(async () => site),
  });
});

test('only what changed is sent, and never outside the server’s limits', () => {
  const f = settingsForm(settings);
  expect(settingsInput(f, settings)).toEqual({ problem: 'Nothing has changed.' });
  // An older server that leaves alarms out: shown as its default, and not sent back as a change.
  expect(f).toMatchObject({ alarmClockIn: true, breaksPerDay: '2', compOffExpiryDays: '60' });
  expect(settingsInput({ ...f, payday: '7', alarmLeftArea: false }, settings)).toEqual({ input: { payday: 7, alarmLeftArea: false } });
  for (const payday of ['', '0', '29', '5.5', 'x']) expect(settingsInput({ ...f, payday }, settings)).toEqual({ problem: 'Payday (day of month): enter a whole number from 1 to 28.' });
});

test('shift rules', () => {
  const f = shiftForm(shift);
  expect(f.earlyGraceMinutes).toBe('10');
  expect(shiftInput({ ...f, graceMinutes: '15' }, shift)).toEqual({ input: { graceMinutes: 15 } });
  expect(shiftInput({ ...f, absentBelowMinutes: '300' }, shift)).toEqual({ problem: 'The absent limit must be lower than the half-day limit.' });
  expect(shiftInput({ ...f, graceMinutes: '121' }, shift)).toHaveProperty('problem');
  const x = shiftExamples(f, shift);
  expect(x.graceMinutes).toBe('Shift starts 10:00 am. Coming in after 10:10 am = 1 mark.');
  expect(x.earlyGraceMinutes).toBe('Shift ends 7:00 pm. Leaving before 6:50 pm = 1 mark.');
  expect(x.halfDayMinMinutes).toBe('Worked 2 h to under 4 h 30 min = half day. A short day is not also a mark.');
});

test('month rules: rupees typed, paise sent', () => {
  const f = monthForm(settings);
  expect(f.bonusRupees).toBe('500');
  expect(monthInput({ ...f, bonusRupees: '750' }, settings)).toEqual({ input: { punctualityBonusPaise: 75000 } });
  expect(monthInput({ ...f, punctualityHalfMaxMarks: '1' }, settings)).toHaveProperty('problem', expect.stringMatching(/^Half bonus limit/));
  expect(monthExamples(f).bonusRupees).toBe('₹500 a month. Full for 0–2 marks. Half for 3–4 marks. None for 5+ marks or any absence without approved leave.');
  expect(monthExamples({ ...f, marksPerHalfDayLop: '0' }).marksPerHalfDayLop).toBe('Marks never cut salary.');
});

test('a site’s place: typed, pasted or tapped', () => {
  expect(placeFromText('9.98, 76.29')).toEqual({ lat: 9.98, lng: 76.29 });
  expect(placeFromText('https://www.google.com/maps/place/X/@9.9816,76.2999,17z/data=1')).toEqual({ lat: 9.9816, lng: 76.2999 });
  expect(placeFromText('https://maps.google.com/?q=9.98,76.29')).toEqual({ lat: 9.98, lng: 76.29 });
  for (const t of ['https://maps.app.goo.gl/abc', '91, 76', '9.98', '']) expect(placeFromText(t)).toBeNull();
  expect(parsePick('pick:9.5,-76.25')).toEqual({ lat: 9.5, lng: -76.25 });
  for (const m of ['ready', 'pick:95,76', 'pick:9,76;x', 'xpick:9,76']) expect(parsePick(m)).toBeNull();
  const f = siteForm(site);
  expect(siteInput(f)).toEqual({ input: { name: 'Showroom', address: 'Demo Road', lat: 9.98, lng: 76.3, radiusM: 150 } });
  expect(siteInput({ ...f, lat: '' })).toHaveProperty('problem', expect.stringMatching(/^Place the site/));
  // An emptied box is not zero degrees.
  expect(siteOnMap({ ...f, lng: ' ' })).toBeNull();
  for (const radiusM of ['49', '2001', '']) expect(siteInput({ ...f, radiusM })).toHaveProperty('problem', expect.stringMatching(/50 to 2000/));
});

test('the routes, each with the version on screen', async () => {
  const calls: unknown[] = [];
  const rec = (m: string) => async (path: string, body?: unknown) => { calls.push([`${m} ${path}`, body]); return {}; };
  const a = createHrSetupApi({ get: rec('GET'), post: rec('POST'), patch: rec('PATCH') } as unknown as Http);
  const place = { name: 'A', address: '', lat: 1, lng: 2, radiusM: 50 };
  await a.settings(); await a.saveSettings(7, { payday: 7 }); await a.shifts(); await a.saveShift('s/1', 2, { graceMinutes: 5 }); await a.sites(); await a.createSite(place); await a.saveSite('w/1', 3, place);
  expect(calls).toEqual([
    ['GET /hr/settings', undefined], ['PATCH /hr/settings', { payday: 7, rev: 7, reason: '' }], ['GET /hr/shifts?active=all&limit=50', undefined],
    ['PATCH /hr/shifts/s%2F1', { graceMinutes: 5, rev: 2, reason: '' }], ['GET /hr/sites?active=all&limit=50', undefined], ['POST /hr/sites', place], ['PATCH /hr/sites/w%2F1', { ...place, rev: 3 }],
  ]);
});

describe('on the screen', () => {
  test('another login sees none of it', async () => {
    mockCaps.isHr = false;
    for (const S of [HrSettingsScreen, RulesScreen, SitesScreen]) expect((await render(S)).words()).toContain('For HR only');
    for (const read of ['settings', 'shifts', 'sites']) expect(mockApi[read]).not.toHaveBeenCalled();
  });
  test('two fast taps save once, with only the change', async () => {
    const s = await render(HrSettingsScreen);
    await s.press('Left the work site');
    await s.press('Save settings', 2);
    expect(mockApi.saveSettings.mock.calls).toEqual([[7, { alarmLeftArea: false }]]);
    expect(s.words()).toContain('Saved.');
  });
  test('someone else saved first: the server’s words stay while the form reads what is there now', async () => {
    mockApi.saveSettings.mockRejectedValue(new ApiError('Settings were changed by someone else since you opened them. Reload and try again.', 409));
    const s = await render(HrSettingsScreen);
    await s.press('Reminder to clock in');
    mockApi.settings.mockResolvedValue({ ...settings, payday: 9, rev: 8 });
    await s.press('Save settings');
    expect(s.words()).toContain('changed by someone else');
    expect(s.all((n) => n.type === 'TextInput').map((n) => n.props.value)).toContain('9');
  });
  test('a shift rule outside its limits never leaves the phone; a good one goes once', async () => {
    const s = await render(RulesScreen);
    await s.type(0, '500');
    await s.press('Save shift rules');
    expect(mockApi.saveShift).not.toHaveBeenCalled();
    expect(s.words()).toContain('from 0 to 120');
    await s.type(0, '20');
    await s.press('Save shift rules', 2);
    expect(mockApi.saveShift.mock.calls).toEqual([['s/1', 2, { graceMinutes: 20 }]]);
  });
  test('a site is saved once with its version; a refusal keeps the form open', async () => {
    mockApi.saveSite.mockRejectedValueOnce(new ApiError('This site was changed by someone else. Reload and try again.', 409));
    const s = await render(SitesScreen);
    await s.press('Edit location');
    await s.press('Save changes', 2);
    expect(mockApi.saveSite).toHaveBeenCalledTimes(1);
    expect(mockApi.saveSite.mock.calls[0].slice(0, 2)).toEqual(['w/1', 3]);
    expect(s.words()).toContain('changed by someone else');
    expect(s.words()).toContain('Edit Showroom');
  });
});
