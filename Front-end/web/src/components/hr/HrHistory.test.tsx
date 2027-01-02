/** HR history: who, what and when as the server worded it; paging; and the edit form never undoing someone else's save. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@/lib/api-types';
import { hrKeys } from '@/lib/hr/keys';
import HrHistory, { HrHistoryList } from './HrHistory';
import EmployeeDetail from './EmployeeDetail';

jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { _id: 'me', role: 'admin' } }) }));
const mockHistory = jest.fn();
const mockGet = jest.fn();
const mockUpdate = jest.fn();
const mockEmpty = jest.fn(async () => ({ items: [], nextCursor: null }));
jest.mock('@/lib/hr/api', () => ({
  hrApi: new Proxy({}, {
    get: (_t, name: string) => ({ history: mockHistory, getEmployee: mockGet, updateEmployee: mockUpdate } as Record<string, unknown>)[name] ?? mockEmpty,
  }),
}));

const row = (id: string, over = {}) => ({
  id, at: '2027-01-02T06:30:00.000Z', text: 'Leave approved', actorName: 'Ada', actorRole: 'Admin', employee: { id: 'E1', name: 'Joe', code: 'AB-1' }, reason: '', changes: ['Status: pending hr → approved'], ...over,
});
const wrap = (ui: React.ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
  return qc;
};
beforeEach(() => { mockHistory.mockReset(); mockGet.mockReset(); mockUpdate.mockReset(); });

it('shows who did it, as what, to whom and when (India time), then loads older ones', async () => {
  mockHistory.mockResolvedValueOnce({ items: [row('1')], nextCursor: 'c1' })
    .mockResolvedValueOnce({ items: [row('2', { text: 'Salary set', actorName: 'system', actorRole: 'Automatic', employee: null, reason: 'Year start' })], nextCursor: null });
  wrap(<HrHistory />);
  expect(await screen.findByText(/Leave approved/)).toHaveTextContent('Leave approved · Joe');
  expect(screen.getByRole('link', { name: 'Joe' })).toHaveAttribute('href', '/hr/employees/E1');
  expect(screen.getByText('Admin')).toBeTruthy();
  expect(screen.getByText(/2 Jan 2027.*12:00/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /more/i }));
  expect(await screen.findByText(/Salary set/)).toBeTruthy();
  expect(screen.getByText('Done automatically')).toBeTruthy();
  expect(screen.getByText('Reason: Year start')).toBeTruthy();
  expect(mockHistory).toHaveBeenLastCalledWith(undefined, 'c1');
});

it('says so when there is nothing, and shows a refusal as a message', async () => {
  mockHistory.mockResolvedValueOnce({ items: [], nextCursor: null });
  wrap(<HrHistoryList employeeId="E1" />);
  expect(await screen.findByText('No changes yet')).toBeTruthy();
  mockHistory.mockRejectedValueOnce(new ApiError(403, 'No', '/x'));
  wrap(<HrHistory />);
  expect(await screen.findByRole('alert')).toBeTruthy();
});

it('someone else saves while the edit form is open: it still saves against the version it was opened on', async () => {
  const joe = { id: 'E1', name: 'Joe', employeeCode: 'AB-1', status: 'active', team: 'sales', designation: 'Seller', rev: 3, workSites: [], onboarding: [], joinDate: '2025-01-01', bank: {} };
  mockHistory.mockResolvedValue({ items: [], nextCursor: null });
  mockGet.mockResolvedValue({ employee: joe });
  mockUpdate.mockRejectedValue(new ApiError(409, 'Someone else changed this', '/x'));
  const qc = wrap(<EmployeeDetail id="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /^Edit$/ }));
  fireEvent.change(screen.getByDisplayValue('Joe'), { target: { value: 'Joseph' } });

  // An admin saves a new designation: the page refreshes underneath.
  mockGet.mockResolvedValue({ employee: { ...joe, designation: 'Store lead', rev: 4 } });
  await act(async () => { await qc.invalidateQueries({ queryKey: hrKeys.all }); });
  await waitFor(() => expect(screen.getByText(/Store lead/)).toBeTruthy());
  expect(screen.getByDisplayValue('Joseph')).toBeTruthy(); // typing kept

  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
  const [, rev, input] = mockUpdate.mock.calls[0];
  expect(rev).toBe(3); // refused by the server, not a silent overwrite
  expect(input).not.toHaveProperty('designation');
});
