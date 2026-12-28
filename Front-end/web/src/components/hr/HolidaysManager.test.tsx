/** Holidays: year list, add (validation, server answer first), remove with confirm, sites, errors. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import HolidaysManager from './HolidaysManager';
import { wrap } from './testUtils';

const listHolidays = jest.fn();
const createHoliday = jest.fn();
const deleteHoliday = jest.fn();
const listSites = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  hrApi: {
    listHolidays: (...a: unknown[]) => listHolidays(...a),
    createHoliday: (...a: unknown[]) => createHoliday(...a),
    deleteHoliday: (...a: unknown[]) => deleteHoliday(...a),
    listSites: (...a: unknown[]) => listSites(...a),
  },
}));

const year = Number(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 4));
const xmas = { id: 'H1', date: `${year}-12-25`, year, name: 'Christmas', sites: [], optional: false };
const onam = { id: 'H2', date: `${year}-08-28`, year, name: 'Onam', sites: ['S2'], optional: true };
const sites = { items: [
  { id: 'S1', name: 'Kochi showroom', active: true }, { id: 'S2', name: 'Calicut', active: true },
], nextCursor: null };

beforeEach(() => {
  [listHolidays, createHoliday, deleteHoliday, listSites].forEach((f) => f.mockReset());
  listSites.mockResolvedValue(sites);
});

it('shows the empty state for the year', async () => {
  listHolidays.mockResolvedValue({ items: [], nextCursor: null });
  wrap(<HolidaysManager />);
  expect(await screen.findByText(new RegExp(`no holidays for ${year}`, 'i'))).toBeTruthy();
  expect(listHolidays).toHaveBeenCalledWith(year, null);
});

it('lists holidays with who they apply to', async () => {
  listHolidays.mockResolvedValue({ items: [onam, xmas], nextCursor: null });
  wrap(<HolidaysManager />);
  expect(await screen.findByText('Christmas')).toBeTruthy();
  expect(screen.getByText('Whole company')).toBeTruthy();
  expect(await screen.findByText('Calicut')).toBeTruthy();
  expect(screen.getByText('Optional')).toBeTruthy();
});

it('switches year', async () => {
  listHolidays.mockResolvedValue({ items: [], nextCursor: null });
  wrap(<HolidaysManager />);
  fireEvent.click(await screen.findByRole('button', { name: /previous year/i }));
  await waitFor(() => expect(listHolidays).toHaveBeenCalledWith(year - 1, null));
});

it('adds a holiday only after checks, for chosen sites, and shows it once the server confirms', async () => {
  listHolidays.mockResolvedValueOnce({ items: [], nextCursor: null }).mockResolvedValue({ items: [xmas], nextCursor: null });
  createHoliday.mockResolvedValue({ holiday: xmas });
  wrap(<HolidaysManager />);
  fireEvent.click(await screen.findByRole('button', { name: /add holiday/i }));
  fireEvent.click(screen.getByRole('button', { name: /^add holiday$/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/pick the day/i);
  fireEvent.change(screen.getByLabelText(/^day/i), { target: { value: `${year}-12-25` } });
  fireEvent.click(screen.getByRole('button', { name: /^add holiday$/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/name/i);
  expect(createHoliday).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: ' Christmas ' } });
  fireEvent.click(await screen.findByLabelText('Kochi showroom'));
  fireEvent.click(screen.getByRole('button', { name: /^add holiday$/i }));
  await waitFor(() => expect(createHoliday).toHaveBeenCalledWith({ date: `${year}-12-25`, name: 'Christmas', kind: 'holiday', optional: false, sites: ['S1'] }));
  expect(await screen.findByText('Christmas')).toBeTruthy();
});

it('adds a day when everyone works from home, and the list says so', async () => {
  const home = { id: 'H3', date: `${year}-09-11`, year, name: 'First Onam', kind: 'work_from_home', sites: [], optional: false };
  listHolidays.mockResolvedValueOnce({ items: [], nextCursor: null }).mockResolvedValue({ items: [home], nextCursor: null });
  createHoliday.mockResolvedValue({ holiday: home });
  wrap(<HolidaysManager />);
  fireEvent.click(await screen.findByRole('button', { name: /add holiday/i }));
  fireEvent.click(screen.getByLabelText(/^optional/i));
  fireEvent.click(screen.getByLabelText(/everyone works from home/i));
  expect(screen.queryByLabelText(/^optional/i)).toBeNull();
  fireEvent.change(screen.getByLabelText(/^day/i), { target: { value: home.date } });
  fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: home.name } });
  fireEvent.click(screen.getByRole('button', { name: /add home day/i }));
  await waitFor(() => expect(createHoliday).toHaveBeenCalledWith({ date: home.date, name: home.name, kind: 'work_from_home', optional: false, sites: [] }));
  expect(await screen.findByText('Work from home')).toBeTruthy();
});

it('shows the server refusal for a duplicate', async () => {
  listHolidays.mockResolvedValue({ items: [], nextCursor: null });
  createHoliday.mockRejectedValue(new ApiError(409, 'Christmas on 2026-12-25 is already a holiday', '/x'));
  wrap(<HolidaysManager />);
  fireEvent.click(await screen.findByRole('button', { name: /add holiday/i }));
  fireEvent.change(screen.getByLabelText(/^day/i), { target: { value: `${year}-12-25` } });
  fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Christmas' } });
  fireEvent.click(screen.getByRole('button', { name: /^add holiday$/i }));
  expect(await screen.findByRole('alert')).toBeTruthy();
});

it('removes only after a confirm', async () => {
  listHolidays.mockResolvedValueOnce({ items: [xmas], nextCursor: null }).mockResolvedValue({ items: [], nextCursor: null });
  deleteHoliday.mockResolvedValue({ holiday: xmas });
  wrap(<HolidaysManager />);
  fireEvent.click(await screen.findByRole('button', { name: /remove christmas/i }));
  expect(deleteHoliday).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /yes, remove/i }));
  await waitFor(() => expect(deleteHoliday).toHaveBeenCalledWith('H1'));
  expect(await screen.findByText(new RegExp(`no holidays for ${year}`, 'i'))).toBeTruthy();
});
