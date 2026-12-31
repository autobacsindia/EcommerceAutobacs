/**
 * The Calls page: the badges, "To call back" with its Called back button, the switch to
 * all calls, the salesperson filter only for people who see everyone, the recording
 * player only where the server allows it — and the words each call is described in.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import CallsPage from './CallsPage';
import { callbackDoneLine, talkTime, whoLine, type CallRow } from './callTypes';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('next/navigation', () => ({ usePathname: () => '/team/calls' }));
jest.mock('@/components/staff/salesActivity/salesActivity', () => ({ noteCallTap: jest.fn() }));

const get = apiClient.get as jest.Mock;
const post = apiClient.post as jest.Mock;

const call = (over: Partial<CallRow> = {}): CallRow => ({
  id: 'exotel:sid1', phone: '+919876543210', customerName: 'Ravi', leadId: null, status: 'missed', durationSec: 0,
  startedAt: '2026-12-17T04:45:00Z', agent: { id: 'u1', name: 'Nevin' }, agentPhone: null, usualAgent: null,
  callback: { needed: true, owner: { id: 'u1', name: 'Nevin' }, doneAt: null, doneByName: '', how: null },
  hasRecording: false, canPlay: false, canMarkCalledBack: true, ...over,
});

let seesAll = false;
beforeEach(() => {
  seesAll = false;
  get.mockReset();
  post.mockReset();
  get.mockImplementation((path: string) => {
    if (path === '/staff/calls/summary') return Promise.resolve({ toCallBack: 1, missedToday: 2, answeredToday: 5, seesAll });
    if (path === '/staff/calls/availability') return Promise.resolve({ people: [], mine: null, canSetOthers: false });
    if (path === '/staff/calls/people') return Promise.resolve({ people: [{ userId: 'u1', name: 'Nevin', head: false }] });
    if (path.includes('view=callback')) return Promise.resolve({ calls: [call()], nextCursor: null, seesAll });
    return Promise.resolve({
      calls: [call({ id: 'exotel:sid2', status: 'answered', durationSec: 185, agent: { id: 'u2', name: 'Akash' }, canMarkCalledBack: false, hasRecording: true, canPlay: true, callback: { needed: false, owner: null, doneAt: null, doneByName: '', how: null } })],
      nextCursor: null,
      seesAll,
    });
  });
});

const renderPage = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CallsPage />
  </QueryClientProvider>,
);

it('opens on "To call back" with the badges, and Called back tells the server', async () => {
  post.mockResolvedValue({ call: call({ callback: { needed: false, owner: null, doneAt: 'x', doneByName: 'Nevin', how: 'button' } }) });
  renderPage();
  expect(await screen.findByText('Ravi')).toBeInTheDocument();
  expect(screen.getByText('To call back — Nevin')).toBeInTheDocument();
  expect(screen.getByText('Missed today').previousSibling).toHaveTextContent('2');
  expect(screen.getByRole('link', { name: /Call \+919876543210/ })).toHaveAttribute('href', 'tel:+919876543210');
  fireEvent.click(screen.getByRole('button', { name: 'Called back, we spoke' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/calls/exotel%3Asid1/called-back', { result: 'answered' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Called, no answer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Called, no answer' }));
  await waitFor(() => expect(post).toHaveBeenLastCalledWith('/staff/calls/exotel%3Asid1/called-back', { result: 'no_answer' }));
  // A salesperson has no "everyone" filter.
  expect(screen.queryByLabelText('Salesperson')).not.toBeInTheDocument();
});

it('All calls shows talk time and a recording player where allowed; the head gets the salesperson filter', async () => {
  seesAll = true;
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'All calls' }));
  expect(await screen.findByText('Answered by Akash')).toBeInTheDocument();
  expect(screen.getByText(/talked 3 min 5 s/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Play recording/ }));
  expect(document.querySelector('audio')).toHaveAttribute('src', '/api/v1/staff/calls/exotel%3Asid2/recording');
  expect(await screen.findByLabelText('Salesperson')).toBeInTheDocument();
});

it('describes calls in plain words', () => {
  expect(talkTime(0)).toBe('');
  expect(talkTime(45)).toBe('45 s');
  expect(talkTime(120)).toBe('2 min');
  expect(whoLine(call({ agent: null, status: 'missed' }))).toBe('Hung up before anyone was rung');
  expect(whoLine(call({ agent: null, agentPhone: '9895000000' }))).toMatch(/no panel login/);
  expect(whoLine(call({ agent: null, rungCount: 4, status: 'missed' }))).toBe('Rang 4 people, nobody answered');
  expect(whoLine(call({ agent: null, rungCount: 4, status: 'answered' }))).toBe('Answered, but Exotel did not say by whom');
  expect(callbackDoneLine(call({ callback: { needed: false, owner: null, doneAt: 'x', doneByName: 'Akash', how: 'answered_later' } }))).toBe('They got through later by Akash');
});
