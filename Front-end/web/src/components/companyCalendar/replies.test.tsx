/** Answering an invitation, who is coming, and finding a time that suits everyone. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import apiClient from '@/lib/api-client';
import FindTime from './FindTime';
import { Chip } from './ItemChip';
import { Answers, ReplyBar, answersFor } from './ReplyBar';
import type { CompanyEvent, CompanyOccurrence, Reply } from './types';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const post = (apiClient as unknown as { post: jest.Mock }).post;
const DAY = '2027-01-05';
const occ = (over: Partial<CompanyOccurrence> = {}) => ({ key: 'k', kind: 'company', id: 'e1', title: 'Review', category: 'meeting', repeat: '', rev: 0, mine: true, audience: { mode: 'people', teams: [], label: '2 people' }, can: { edit: false }, onDay: DAY, day: DAY, endDay: DAY, time: '11:00', endTime: '12:00', moved: false, asked: true, reply: '', ...over }) as CompanyOccurrence;
const event = (over: Partial<CompanyEvent> = {}) => ({ id: 'e1', repeat: '', createdByName: 'Owner', audience: { mode: 'people', teams: [], label: '', people: [{ id: 'joe', name: 'Joe' }, { id: 'pia', name: 'Pia' }] }, replies: [], asked: true, ...over }) as unknown as CompanyEvent;
const draw = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
beforeEach(() => post.mockReset());

it('an answer for a date beats the one for all dates; a moved date is asked again', () => {
  const all: Reply = { id: 'joe', name: 'Joe', answer: 'yes', onDay: null };
  const own: Reply = { id: 'joe', name: 'Joe', answer: 'no', onDay: DAY };
  expect(answersFor([own, all], occ({ repeat: 'weekly' }))).toEqual([own]);
  expect(answersFor([own, all], occ({ repeat: 'weekly', onDay: '2027-01-12' }))).toEqual([all]);
  expect(answersFor([all], occ({ repeat: 'weekly', moved: true }))).toEqual([]);
});

it('answers one date or all of them, and a second press takes it back', async () => {
  const onSaved = jest.fn();
  post.mockResolvedValue({ success: true, event: event() });
  const { unmount } = draw(<ReplyBar e={event({ repeat: 'weekly' })} on={occ({ repeat: 'weekly' })} me="joe" onSaved={onSaved} />);
  fireEvent.change(screen.getByLabelText(/Note for the organiser/), { target: { value: 'At the bank' } });
  fireEvent.click(screen.getByRole('button', { name: 'No' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(post).toHaveBeenLastCalledWith('/staff/company-calendar/events/e1/reply?v=2', { answer: 'no', note: 'At the bank', onDay: DAY });
  fireEvent.click(screen.getByRole('checkbox', { name: /For every date/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
  await waitFor(() => expect(post).toHaveBeenLastCalledWith(expect.any(String), { answer: 'yes', note: 'At the bank' }));
  unmount();
  draw(<ReplyBar e={event({ replies: [{ id: 'joe', name: 'Joe', answer: 'yes', onDay: null }] })} on={occ()} me="joe" onSaved={onSaved} />);
  expect(screen.getByRole('button', { name: 'Yes', pressed: true })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
  await waitFor(() => expect(post).toHaveBeenLastCalledWith(expect.any(String), { answer: '', note: '' }));
});

it('lists who is coming and who has not answered', () => {
  draw(<Answers e={event({ replies: [{ id: 'joe', name: 'Joe', answer: 'no', onDay: null, note: 'At the bank' }] })} on={occ()} />);
  expect(screen.getByText(/Not coming \(1\):/).parentElement).toHaveTextContent('Joe (At the bank)');
  expect(screen.getByText('No answer yet: Pia')).toBeInTheDocument();
});

it('an event you turned down is struck through, and read out as such', () => {
  draw(<Chip item={occ({ reply: 'no' })} onOpen={jest.fn()} />);
  expect(screen.getByRole('button', { name: /you are not coming$/ })).toHaveClass('line-through');
});

it('find a time: free times to pick, and busy or away in words for each person', async () => {
  post.mockResolvedValue({
    success: true, closed: [{ day: '2027-01-06', name: 'Test holiday' }], suggest: [{ day: DAY, start: '12:30', end: '13:30' }],
    people: [{ id: 'joe', name: 'Joe', busy: [{ day: DAY, start: '11:00', end: '12:30' }], away: [] }, { id: 'pia', name: 'Pia', busy: [], away: [{ day: '2027-01-06', half: false }] }],
  });
  const onPick = jest.fn();
  draw(<FindTime ask={{ kind: 'meeting', audience: {} }} day={DAY} today="2027-01-04" startTime="11:00" endTime="12:00" onPick={onPick} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Tue 5 Jan, 12:30 PM' }));
  expect(onPick).toHaveBeenCalledWith({ day: DAY, startTime: '12:30', endTime: '13:30' });
  expect(post).toHaveBeenCalledWith('/staff/company-calendar/availability', expect.objectContaining({ from: DAY, to: '2027-01-18', length: 60 }));
  const rows = () => screen.getAllByRole('listitem').map((r) => within(r).getByText(/^: /).textContent);
  expect(rows()).toEqual([': busy 11 AM to 12:30 PM', ': free']);
  fireEvent.click(screen.getByRole('button', { name: 'Day after' }));
  expect(rows()).toEqual([': free', ': away']);
  expect(screen.getByText(/Test holiday/)).toBeInTheDocument();
  expect(post).toHaveBeenCalledTimes(1);
});
