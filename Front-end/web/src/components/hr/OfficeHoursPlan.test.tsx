/** Office hours by date: what is shown, planning a change, removing it, and what is refused before it is sent. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { HrSettings } from '@/lib/hr/types';
import OfficeHoursPlan from './OfficeHoursPlan';
import { wrap } from './testUtils';

const LINES = [{ from: '2000-01-01', start: '10:00', end: '18:00' }, { from: '2027-01-01', start: '09:00', end: '17:00' }, { from: '2027-06-01', start: '08:00', end: '16:00' }];
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: async () => ({ officeHours: LINES }) } }));
const updateSettings = jest.fn();
jest.mock('@/lib/hr/api', () => ({ hrApi: { updateSettings: (...a: unknown[]) => updateSettings(...a) } }));
jest.mock('@/lib/hr/format', () => ({ ...jest.requireActual('@/lib/hr/format'), todayIST: () => '2027-03-10' }));

const OWN = [LINES[2]];
const show = () => wrap(<OfficeHoursPlan settings={{ rev: 4, officeHours: OWN } as HrSettings} />);
const fill = (from: string, start: string, end: string) => {
  fireEvent.change(screen.getByLabelText('New hours from'), { target: { value: from } });
  fireEvent.change(screen.getByLabelText('Opens'), { target: { value: start } });
  fireEvent.change(screen.getByLabelText('Closes'), { target: { value: end } });
  fireEvent.click(screen.getByRole('button', { name: 'Plan new hours' }));
};
beforeEach(() => updateSettings.mockReset().mockResolvedValue({ settings: { rev: 5, officeHours: OWN } }));

it('shows today\'s hours and the planned ones, not the old ones', async () => {
  show();
  expect(await screen.findByText('9 am – 5 pm')).toBeInTheDocument();
  expect(screen.getByText('8 am – 4 pm')).toBeInTheDocument();
  expect(screen.queryByText('10 am – 6 pm')).toBeNull();
});

it('adds a change to those already planned, with the version it was read at', async () => {
  show();
  fill('2027-09-01', '09:30', '17:30');
  await waitFor(() => expect(updateSettings).toHaveBeenCalledWith(4, { officeHours: [...OWN, { from: '2027-09-01', start: '09:30', end: '17:30' }] }));
});

it('refuses a day already worked and a closing time before opening', async () => {
  show();
  fill('2027-03-10', '09:00', '17:00');
  expect(await screen.findByRole('alert')).toHaveTextContent(/tomorrow at the earliest/);
  fill('2027-03-11', '17:00', '09:00');
  expect(screen.getByRole('alert')).toHaveTextContent(/after opening time/);
  expect(updateSettings).not.toHaveBeenCalled();
});

it('removes a planned change', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: /Remove the hours from/ }));
  await waitFor(() => expect(updateSettings).toHaveBeenCalledWith(4, { officeHours: [] }));
});
