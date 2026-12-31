/**
 * The GTM team report: per-person counts for a day or range, reply time and closing,
 * and the admin's target editor (only the admin sees it).
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SalesTeamReport from './SalesTeamReport';

const get = jest.fn();
const put = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a) } }));
let role = 'admin';
jest.mock('@/components/staff/calls/CallsReport', () => ({ __esModule: true, default: () => null }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { role } }) }));

const person = (id: string, name: string, f: number, taken = 0, days = [{ day: '2026-12-17', followUps: f, messages: 3, calls: 2, taken }]) => ({
  id, name, head: false, totals: { followUps: f, messages: 3, calls: 2, taken }, daysAtTarget: f >= 50 ? 1 : 0, workdays: days.length, averagePerWorkday: f, days,
});
const metrics = {
  days: 30, definitions: { replyTime: 'Office minutes…', closing: 'Paid orders…' },
  people: [{ userId: 'a', name: 'Anu', replyTime: { replies: 12, avgOfficeMinutes: 75 }, closing: { responded: 40, chats: 20, leads: 15, metaLeads: 5, closed: 6, ratePercent: 15 } }],
};

function answer(url: string) {
  if (url.startsWith('/staff/sales-activity/team')) {
    const q = new URLSearchParams(url.split('?')[1]);
    return Promise.resolve({ from: q.get('from'), to: q.get('to'), target: 50, takenTarget: 25, people: [person('b', 'Babu', 20, 7), person('a', 'Anu', 55, 26)] });
  }
  if (url.startsWith('/staff/gtm-metrics')) return Promise.resolve(metrics);
  if (url === '/staff/sales-activity/target') return Promise.resolve({ target: { dailyFollowUps: 50, dailyNewLeads: 50, updatedAt: null, updatedByName: '' } });
  if (url === '/staff/sales-activity/on-call') {
    return Promise.resolve({ onCall: { userId: null, name: '', updatedAt: null, updatedByName: '', choices: [{ id: 'u1', name: 'Anu' }, { id: 'u2', name: 'Babu' }] } });
  }
  return Promise.reject(new Error(`unexpected ${url}`));
}

const renderReport = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SalesTeamReport /></QueryClientProvider>,
);

beforeEach(() => { role = 'admin'; get.mockReset(); put.mockReset(); get.mockImplementation(answer); });

it('today: each person, most follow-ups first, against the target, with a team total', async () => {
  renderReport();
  await screen.findByText('Team');
  const table = screen.getAllByRole('table')[0];
  const rows = within(table).getAllByRole('row');
  expect(rows[1]).toHaveTextContent('Anu');
  expect(rows[1]).toHaveTextContent('55 / 50');
  expect(rows[2]).toHaveTextContent('Babu');
  expect(within(table).getByRole('columnheader', { name: 'New leads taken' })).toBeInTheDocument();
  expect(rows[1]).toHaveTextContent('26 / 25');
  expect(rows[2]).toHaveTextContent('7 / 25');
  expect(rows[rows.length - 1]).toHaveTextContent('Team7533');
  expect(get.mock.calls.some(([u]) => /^\/staff\/sales-activity\/team\?from=\d{4}-\d{2}-\d{2}&to=/.test(u))).toBe(true);
});

it('a range shows average and days at target, and a person opens by day', async () => {
  renderReport();
  fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
  expect(await screen.findByText('Days at follow-up target')).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: /Anu/ }));
  expect(screen.getByRole('list', { name: 'Anu by day' })).toHaveTextContent('26 new');
});

it('a server without the new-leads target still shows the count, with no "/ target"', async () => {
  get.mockImplementation(async (u: string) => {
    const res = await answer(u);
    return u.startsWith('/staff/sales-activity/team') ? { ...res, takenTarget: undefined } : res;
  });
  renderReport();
  await screen.findByText('Team');
  const anu = within(screen.getAllByRole('table')[0]).getAllByRole('row')[1];
  expect(within(anu).getAllByRole('cell')[2]).toHaveTextContent(/^26$/);
});

it('picked dates the wrong way round are refused before asking the server', async () => {
  renderReport();
  fireEvent.click(screen.getByRole('button', { name: 'Pick dates' }));
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2020-03-20' } });
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2020-03-10' } });
  expect(screen.getByRole('alert')).toHaveTextContent('The start date is after the end date.');
  expect(get.mock.calls.some(([u]) => u.includes('from=2020-03-20'))).toBe(false);
});

it('reply time and closing rate per person', async () => {
  renderReport();
  expect(await screen.findByText('1 h 15 min')).toBeInTheDocument();
  expect(screen.getByText('15%')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '90 days' }));
  expect(get).toHaveBeenCalledWith('/staff/gtm-metrics?days=90');
});

it('the admin changes the target; it must be 1 to 500', async () => {
  put.mockResolvedValue({ target: { dailyFollowUps: 60, dailyNewLeads: 50, updatedAt: '2026-12-17T08:00:00Z', updatedByName: 'Admin' } });
  renderReport();
  const input = await screen.findByLabelText(/Daily follow-up target/);
  await waitFor(() => expect(input).toHaveValue(50));
  const form = within(input.closest('form') as HTMLElement);
  fireEvent.change(input, { target: { value: '0' } });
  expect(form.getByText('A whole number from 1 to 500.')).toBeInTheDocument();
  expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
  fireEvent.change(input, { target: { value: '60' } });
  fireEvent.click(form.getByRole('button', { name: 'Save' }));
  expect(await form.findByText('Saved. It is now 60.')).toBeInTheDocument();
  expect(put).toHaveBeenCalledWith('/staff/sales-activity/target', { dailyFollowUps: 60 });
});

it('the admin sets the new-leads target on its own', async () => {
  put.mockResolvedValue({ target: { dailyFollowUps: 50, dailyNewLeads: 30, updatedAt: null, updatedByName: 'Admin' } });
  renderReport();
  const input = await screen.findByLabelText(/New leads to take a day/);
  await waitFor(() => expect(input).toHaveValue(50));
  const form = within(input.closest('form') as HTMLElement);
  fireEvent.change(input, { target: { value: '30' } });
  fireEvent.click(form.getByRole('button', { name: 'Save' }));
  expect(await form.findByText('Saved. It is now 30.')).toBeInTheDocument();
  expect(put).toHaveBeenCalledWith('/staff/sales-activity/target', { dailyNewLeads: 30 });
});

it('the admin sets the whole team\'s monthly sales target in rupees', async () => {
  put.mockResolvedValue({ target: { dailyFollowUps: 50, dailyNewLeads: 50, monthlyTeamSales: 4500000, updatedAt: null, updatedByName: 'Admin' } });
  renderReport();
  const input = await screen.findByLabelText(/Monthly sales target in ₹ \(whole GTM team together\)/);
  const form = within(input.closest('form') as HTMLElement);
  fireEvent.change(input, { target: { value: '4500000' } });
  fireEvent.click(form.getByRole('button', { name: 'Save' }));
  expect(await form.findByText('Saved. It is now ₹45,00,000.')).toBeInTheDocument();
  expect(put).toHaveBeenCalledWith('/staff/sales-activity/target', { monthlyTeamSales: 4500000 });
});

it('the admin picks who is on call for after-hours leads; empty means the GTM head', async () => {
  put.mockResolvedValue({ onCall: { userId: 'u2', name: 'Babu', updatedAt: null, updatedByName: 'Admin', choices: [] } });
  renderReport();
  const picker = await screen.findByRole('combobox', { name: /On call for new leads/ });
  await waitFor(() => expect(within(picker).getByRole('option', { name: 'Babu' })).toBeInTheDocument());
  expect(picker).toHaveValue('');
  fireEvent.change(picker, { target: { value: 'u2' } });
  fireEvent.click(within(picker.closest('form') as HTMLElement).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/staff/sales-activity/on-call', { userId: 'u2' }));
  expect(await screen.findByText('Saved. Babu gets after-hours leads.')).toBeInTheDocument();
});

it('the GTM head sees the report but not the target editor', async () => {
  role = 'staff';
  renderReport();
  await screen.findAllByRole('table');
  expect(screen.queryByLabelText(/Daily follow-up target/)).not.toBeInTheDocument();
  expect(get).not.toHaveBeenCalledWith('/staff/sales-activity/target');
});

it('a refused report says so', async () => {
  get.mockImplementation((u: string) => (u.startsWith('/staff/sales-activity/team') ? Promise.reject(new Error('Forbidden')) : answer(u)));
  renderReport();
  expect(await screen.findByText(/Could not load the report/)).toBeInTheDocument();
});
