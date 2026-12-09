/**
 * Work sites: the map picker and the numbers are one value, a pasted Google
 * Maps link moves the pin, edits send the rev, and bad input never reaches the
 * server. Leaflet itself is replaced by a stand-in (jsdom has no layout).
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import SitesAndSettings from './SitesAndSettings';
import { latLngFromText, parseLatLng } from './SiteMap';
import { wrap } from './testUtils';

const listSites = jest.fn();
const createSite = jest.fn();
const updateSite = jest.fn();
const listShifts = jest.fn();
const getSettings = jest.fn();
const updateSettings = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  hrApi: {
    listSites: (...a: unknown[]) => listSites(...a),
    createSite: (...a: unknown[]) => createSite(...a),
    updateSite: (...a: unknown[]) => updateSite(...a),
    listShifts: (...a: unknown[]) => listShifts(...a),
    getSettings: (...a: unknown[]) => getSettings(...a),
    updateSettings: (...a: unknown[]) => updateSettings(...a),
  },
}));

// Stand-in maps: the picker shows its value and offers a "click the map" button.
jest.mock('./SiteMap', () => {
  const actual = jest.requireActual('./SiteMap');
  return {
    ...actual,
    SiteLocationPicker: ({ value, radiusM, onChange }: { value: { lat: number; lng: number } | null; radiusM: number; onChange: (p: { lat: number; lng: number }) => void }) => (
      <div>
        <p data-testid="pin">{value ? `${value.lat},${value.lng} r${radiusM}` : 'no pin'}</p>
        <button type="button" onClick={() => onChange({ lat: 9.9816, lng: 76.2999 })}>click map</button>
      </div>
    ),
    SitesOverviewMap: ({ sites }: { sites: { name: string }[] }) => <p data-testid="overview">{sites.map((s) => s.name).join('|')}</p>,
  };
});

jest.mock('leaflet/dist/leaflet.css', () => ({}), { virtual: true });

const site = { id: 'W1', name: 'Main showroom', address: 'MG Road', lat: 9.98, lng: 76.29, radiusM: 150, active: true, rev: 3 };

beforeEach(() => {
  [listSites, createSite, updateSite, listShifts, getSettings, updateSettings].forEach((m) => m.mockReset());
  listSites.mockResolvedValue({ items: [site], nextCursor: null });
  listShifts.mockResolvedValue({ items: [], nextCursor: null });
  getSettings.mockResolvedValue({ settings: { rev: 1 } });
});

describe('reading a location out of what HR pastes', () => {
  test('Google Maps links and plain "lat, lng"', () => {
    expect(latLngFromText('https://www.google.com/maps/place/X/@9.9816,76.2999,17z/data=')).toEqual({ lat: 9.9816, lng: 76.2999 });
    expect(latLngFromText('https://maps.google.com/?q=9.9816,76.2999')).toEqual({ lat: 9.9816, lng: 76.2999 });
    expect(latLngFromText(' 12.9716, 77.5946 ')).toEqual({ lat: 12.9716, lng: 77.5946 });
    expect(latLngFromText('-33.86,151.2')).toEqual({ lat: -33.86, lng: 151.2 });
  });
  test('nonsense and out-of-range → nothing', () => {
    expect(latLngFromText('MG Road, Kochi')).toBeNull();
    expect(latLngFromText('95, 76')).toBeNull();
    expect(parseLatLng('', '76')).toBeNull();
    expect(parseLatLng('9.9', 'abc')).toBeNull();
    expect(parseLatLng('9.9', '200')).toBeNull();
  });
});

it('shows every site on the overview map, with an Edit location button', async () => {
  wrap(<SitesAndSettings />);
  expect(await screen.findByTestId('overview')).toHaveTextContent('Main showroom');
  expect(screen.getByRole('button', { name: 'Edit location' })).toBeTruthy();
});

it('adding a site: click the map, set the range, save', async () => {
  createSite.mockResolvedValue({ site: { ...site, id: 'W2' } });
  wrap(<SitesAndSettings />);
  fireEvent.click(await screen.findByRole('button', { name: /add site/i }));
  fireEvent.change(screen.getByLabelText('Site name'), { target: { value: 'Workshop' } });
  expect(screen.getByTestId('pin')).toHaveTextContent('no pin');
  fireEvent.click(screen.getByRole('button', { name: 'click map' }));
  expect(screen.getByTestId('pin')).toHaveTextContent('9.9816,76.2999 r150');
  expect((screen.getByLabelText('Latitude') as HTMLInputElement).value).toBe('9.9816');
  fireEvent.change(screen.getByLabelText('Clock-in allowed within (metres)'), { target: { value: '200' } });
  expect(screen.getByTestId('pin')).toHaveTextContent('r200');
  fireEvent.click(screen.getByRole('button', { name: 'Add site' }));
  await waitFor(() => expect(createSite).toHaveBeenCalledWith({ name: 'Workshop', address: '', lat: 9.9816, lng: 76.2999, radiusM: 200 }));
});

it('a pasted Google Maps link fills the numbers and moves the pin', async () => {
  wrap(<SitesAndSettings />);
  fireEvent.click(await screen.findByRole('button', { name: /add site/i }));
  fireEvent.change(screen.getByLabelText(/paste a google maps link/i), { target: { value: 'https://www.google.com/maps/@12.9716,77.5946,18z' } });
  expect((screen.getByLabelText('Latitude') as HTMLInputElement).value).toBe('12.9716');
  expect((screen.getByLabelText('Longitude') as HTMLInputElement).value).toBe('77.5946');
  expect(screen.getByTestId('pin')).toHaveTextContent('12.9716,77.5946');
});

it('no location or a bad range → told why, nothing sent', async () => {
  wrap(<SitesAndSettings />);
  fireEvent.click(await screen.findByRole('button', { name: /add site/i }));
  fireEvent.change(screen.getByLabelText('Site name'), { target: { value: 'Workshop' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add site' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/place the site on the map/i);
  fireEvent.click(screen.getByRole('button', { name: 'click map' }));
  fireEvent.change(screen.getByLabelText('Clock-in allowed within (metres)'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add site' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/how far from the centre/i);
  expect(createSite).not.toHaveBeenCalled();
});

it('editing a site moves it with the rev the server gave', async () => {
  updateSite.mockResolvedValue({ site: { ...site, rev: 4 } });
  wrap(<SitesAndSettings />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit location' }));
  expect(screen.getByTestId('pin')).toHaveTextContent('9.98,76.29 r150');
  fireEvent.click(screen.getByRole('button', { name: 'click map' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(updateSite).toHaveBeenCalledWith('W1', 3, {
    name: 'Main showroom', address: 'MG Road', lat: 9.9816, lng: 76.2999, radiusM: 150,
  }));
});

describe('phone alarm settings', () => {
  const base = {
    rev: 4, maxFaceAttempts: 3, offlineMaxHours: 24, gpsMaxAccuracyM: 100, payday: 1, leaveHeadStep: true, includeIncentives: false,
    clockInReminder: true, clockOutReminder: true,
  };
  test('an older server (no alarm fields) shows the defaults and saving nothing sends nothing', async () => {
    getSettings.mockResolvedValue({ settings: base });
    wrap(<SitesAndSettings />);
    const box = await screen.findByLabelText(/Alarm: left the work site/);
    expect(box).toBeChecked();
    expect(screen.getByLabelText(/Each break \(minutes\)/)).toHaveValue(30);
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Nothing has changed.')).toBeTruthy();
    expect(updateSettings).not.toHaveBeenCalled();
  });
  test('sends only what changed, with the rev', async () => {
    getSettings.mockResolvedValue({ settings: { ...base, alarmLeftArea: true, breaksPerDay: 2, breakMinutes: 30 } });
    updateSettings.mockResolvedValue({ settings: { ...base, rev: 5, alarmLeftArea: false, breakMinutes: 45 } });
    wrap(<SitesAndSettings />);
    fireEvent.click(await screen.findByLabelText(/Alarm: left the work site/));
    fireEvent.change(screen.getByLabelText(/Each break \(minutes\)/), { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith(4, { alarmLeftArea: false, breakMinutes: 45 }));
  });
  test('clock-in movement check: off by default (one look); HR can turn it on', async () => {
    getSettings.mockResolvedValue({ settings: base });
    updateSettings.mockResolvedValue({ settings: { ...base, rev: 5, punchMovementCheck: true } });
    wrap(<SitesAndSettings />);
    const box = await screen.findByLabelText(/Ask for a head movement at clock-in/);
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith(4, { punchMovementCheck: true }));
  });
});
