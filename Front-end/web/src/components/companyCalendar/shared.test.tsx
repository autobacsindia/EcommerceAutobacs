/** Shared calendars: making one, its sharing, and adding an event to it. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import apiClient from '@/lib/api-client';
import CalendarForm from './CalendarForm';
import CompanyEventForm from './CompanyEventForm';
import type { CompanyEvent, CompanyFeed, SharedCalendar } from './types';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));
const api = apiClient as unknown as { get: jest.Mock; post: jest.Mock; patch: jest.Mock };
const you = (over = {}) => ({ id: 'me', name: 'Me', team: 'accounts', role: 'employee', canAdd: ['personal'], sales: false, ...over }) as CompanyFeed['you'];
const head = you({ role: 'head', canAdd: ['meeting', 'event', 'deadline', 'personal'], canShare: true });
const training: SharedCalendar = { id: 'c1', name: 'Training', colour: 'teal', rev: 3, kinds: ['meeting', 'event', 'deadline'], label: 'Accounts', can: { add: true, run: true }, audience: { mode: 'teams', teams: ['accounts'], people: [] }, editors: [{ id: 'joe', name: 'Joe' }] };
const draw = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.get.mockResolvedValue({ teams: [{ key: 'accounts', label: 'Accounts' }], people: [{ id: 'me', name: 'Me', team: 'accounts' }, { id: 'joe', name: 'Joe', team: 'accounts' }] });
  api.post.mockResolvedValue({ calendar: { ...training, rev: 4 }, event: { title: 'x' }, outcome: 'saved' });
  api.patch.mockResolvedValue({ calendar: { ...training, rev: 4 } });
});

it('a head makes one for their team and picks who else may add', async () => {
  const onSaved = jest.fn();
  draw(<CalendarForm you={head} onSaved={onSaved} onDirty={jest.fn()} onCancel={jest.fn()} />);
  expect(screen.queryByRole('radio', { name: 'Everyone' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText('Give the calendar a name.')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Training' } });
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Joe' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Calendar “Training” saved.'));
  expect(api.post).toHaveBeenCalledWith('/staff/company-calendar/calendars', expect.objectContaining({ name: 'Training', colour: 'teal', editors: ['joe'], audience: { mode: 'teams', teams: ['accounts'], people: [] } }));
});

it('closing asks first and can be undone', async () => {
  const onSaved = jest.fn();
  draw(<CalendarForm you={head} existing={training} onSaved={onSaved} onDirty={jest.fn()} onCancel={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Close calendar' }));
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Yes, close it' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Calendar “Training” closed.', expect.any(Function)));
  await expect(onSaved.mock.calls[0][1]()).resolves.toEqual({ outcome: 'saved' });
  expect(api.post).toHaveBeenLastCalledWith('/staff/company-calendar/calendars/c1/reopen', { rev: 4 });
});

it('an employee who may add to one picks it, and is not asked who it is for', async () => {
  draw(<CompanyEventForm day="2027-01-05" you={you()} calendars={[training]} onSaved={jest.fn()} onDirty={jest.fn()} onCancel={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Fitting course' } });
  fireEvent.change(screen.getByLabelText('Calendar'), { target: { value: 'c1' } });
  expect(screen.getByText('In “Training”. Seen by: Accounts.')).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Event', checked: true })).toBeInTheDocument();
  expect(screen.queryByText('Who is it for?')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.post).toHaveBeenCalled());
  const body = api.post.mock.calls[0][1];
  expect(body).toMatchObject({ kind: 'event', calendar: 'c1' });
  expect(body).not.toHaveProperty('audience');
});

it('going back to "My own calendar" makes it personal again', () => {
  draw(<CompanyEventForm day="2027-01-05" you={you()} calendars={[training]} onSaved={jest.fn()} onDirty={jest.fn()} onCancel={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('Calendar'), { target: { value: 'c1' } });
  fireEvent.change(screen.getByLabelText('Calendar'), { target: { value: '' } });
  expect(screen.getByText('Only you see it. Not your team, not HR, not an admin.')).toBeInTheDocument();
});

it('changing an event in a calendar sends no audience', async () => {
  const e = { kind: 'company', id: 'e1', title: 'Course', category: 'event', calendar: 'c1', repeat: '', day: '2027-01-05', endDay: '2027-01-05', time: '11:00', endTime: '12:00', exceptions: [], audience: { mode: 'teams', teams: ['accounts'], label: 'Accounts', people: [] }, reminderMin: null, rev: 0, can: { edit: true } } as unknown as CompanyEvent;
  draw(<CompanyEventForm day="2027-01-05" you={you()} calendars={[training]} existing={e} onSaved={jest.fn()} onDirty={jest.fn()} onCancel={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Course 2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  expect(api.patch.mock.calls[0][1]).not.toHaveProperty('audience');
  expect(api.patch.mock.calls[0][1]).not.toHaveProperty('calendar');
});
