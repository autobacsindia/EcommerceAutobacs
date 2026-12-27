/**
 * Resolve / Open again: reasons come from the server, "Other" needs a note, a press
 * sends once, a conflict closes the form, and a resolved one offers only Open again.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ResolveControl, { ResolutionLog, ResolvedNote, type Resolved } from './ResolveControl';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));

const INFO = {
  reasons: [{ key: 'wrong_number', label: 'Wrong number', needsNote: false }, { key: 'other', label: 'Other', needsNote: true }],
  noteMax: 500, otherOpenLeads: 0, openQuotations: [] as string[],
};
const DONE: Resolved = { at: '2026-12-27T06:00:00.000Z', by: 'Priya', reason: 'other', label: 'Other', note: 'Spam' };
const onSaved = jest.fn();
const onError = jest.fn();
const show = (props: { what?: 'lead' | 'chat'; resolved?: Resolved | null; extra?: Record<string, unknown> } = {}) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ResolveControl path="/staff/leads/l1" what="lead" resolved={null} onSaved={onSaved} onError={onError} {...props} />
  </QueryClientProvider>,
);
const openForm = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  await screen.findByRole('radio', { name: 'Wrong number' });
};
beforeEach(() => { [get, post, onSaved, onError].forEach((f) => f.mockReset()); get.mockResolvedValue(INFO); });

it('asks why, then sends the reason once and hands back the answer', async () => {
  let finish: (v: unknown) => void = () => {};
  post.mockReturnValue(new Promise((r) => { finish = r; }));
  show();
  await openForm();
  const save = screen.getByRole('button', { name: 'Resolve lead' });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole('radio', { name: 'Wrong number' }));
  fireEvent.click(save);
  await waitFor(() => expect(save).toBeDisabled());
  fireEvent.click(save);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/staff/leads/l1/resolve', { reason: 'wrong_number', note: '' });
  expect(onSaved).not.toHaveBeenCalled();
  finish({ lead: { id: 'l1' } });
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ lead: { id: 'l1' } }));
  expect(screen.queryByRole('form')).not.toBeInTheDocument();
});

it('Other needs a note', async () => {
  show();
  await openForm();
  fireEvent.click(screen.getByRole('radio', { name: 'Other' }));
  expect(screen.getByRole('button', { name: 'Resolve lead' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('What happened? (required)'), { target: { value: 'Asked us to stop' } });
  expect(screen.getByRole('button', { name: 'Resolve lead' })).toBeEnabled();
});

it('says what stays open: other leads and quotations', async () => {
  get.mockResolvedValue({ ...INFO, otherOpenLeads: 2, openQuotations: ['Q-12'] });
  show();
  await openForm();
  expect(screen.getByText(/2 other open leads/)).toBeInTheDocument();
  expect(screen.getByText(/Quotation Q-12 is still open/)).toBeInTheDocument();
});

it('a conflict closes the form; a dropped connection keeps it, with the choice', async () => {
  show({ what: 'chat', extra: { lastInboundAt: 'T1' } });
  await openForm();
  fireEvent.click(screen.getByRole('radio', { name: 'Wrong number' }));
  post.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByRole('button', { name: 'Resolve chat' }));
  await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('radio', { name: 'Wrong number' })).toBeChecked();
  expect(post).toHaveBeenCalledWith('/staff/leads/l1/resolve', { reason: 'wrong_number', note: '', lastInboundAt: 'T1' });
  post.mockRejectedValueOnce(Object.assign(new Error('changed'), { status: 409 }));
  fireEvent.click(screen.getByRole('button', { name: 'Resolve chat' }));
  await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument());
});

it('a resolved one shows who, why and Open again', async () => {
  post.mockResolvedValue({ lead: { id: 'l1' } });
  render(<ResolvedNote resolved={DONE} />);
  expect(screen.getByText(/by Priya/)).toHaveTextContent('Other');
  expect(screen.getByText('Spam')).toBeInTheDocument();
  show({ resolved: DONE });
  expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Open again' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/leads/l1/reopen', {}));
});

it('a chat lists earlier times, without repeating the current one', () => {
  const entry = (type: 'resolve' | 'reopen', at: string, label: string | null) => ({ type, at, by: 'Arjun', label, note: '' });
  const log = [entry('resolve', '2026-12-27T06:00:00.000Z', 'Duplicate'), entry('reopen', '2026-12-26T06:00:00.000Z', null), entry('resolve', '2026-12-25T06:00:00.000Z', 'Wrong number')];
  render(<ResolutionLog log={log} resolved />);
  expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual([expect.stringContaining('Opened again by Arjun'), expect.stringContaining('Wrong number')]);
});
