/** HR notices: post is never optimistic, the same request id is reused on retry, read X / Y and who hasn't read. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import { announcementForm, readLabel } from '@/lib/hr/announcements';
import Announcements from './Announcements';
import { deferred, wrap } from './testUtils';

const list = jest.fn();
const create = jest.fn();
const reads = jest.fn();
jest.mock('@/lib/hr/announcements', () => {
  const actual = jest.requireActual('@/lib/hr/announcements');
  return {
    ...actual,
    newClientRequestId: () => 'req-fixed-0001',
    announcementApi: {
      list: (...a: unknown[]) => list(...a),
      create: (...a: unknown[]) => create(...a),
      reads: (...a: unknown[]) => reads(...a),
      setPinned: jest.fn(),
      remove: jest.fn(),
      attachment: jest.fn(),
    },
  };
});

const notice = {
  id: 'A1', title: 'Office closed Friday', body: 'Diwali', attachment: null,
  audience: { all: true, teams: [], label: 'Everyone' }, pinned: false, publishedAt: '2026-11-20T04:30:00Z',
  createdByName: 'Hema', readCount: 18, audienceCount: 20,
};

beforeEach(() => { list.mockReset(); create.mockReset(); reads.mockReset(); });

const fill = () => {
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Team lunch' } });
  fireEvent.change(screen.getByLabelText('Notice text'), { target: { value: 'Friday 1pm' } });
};

it('shows the empty state', async () => {
  list.mockResolvedValue({ items: [], nextCursor: null });
  wrap(<Announcements />);
  expect(await screen.findByText(/no notices yet/i)).toBeTruthy();
});

it('shows read X / Y and, when opened, who has not read', async () => {
  list.mockResolvedValue({ items: [notice], nextCursor: null });
  reads.mockResolvedValue({
    announcement: notice, audienceCount: 20, readCount: 18,
    read: [{ id: 'E1', name: 'Amit', team: 'sales', teamLabel: 'GTM', designation: '', readAt: '2026-11-20T05:00:00Z' }],
    notRead: [{ id: 'E2', name: 'Bina', team: 'accounts', teamLabel: 'Accounts', designation: '' }],
  });
  wrap(<Announcements />);
  fireEvent.click(await screen.findByRole('button', { name: /read by 18 \/ 20/i }));
  expect(await screen.findByText(/Bina · Accounts/)).toBeTruthy();
  expect(reads).toHaveBeenCalledWith('A1');
});

it('needs a title and text, and teams when "Chosen teams"', async () => {
  list.mockResolvedValue({ items: [], nextCursor: null });
  wrap(<Announcements />);
  fireEvent.click(await screen.findByRole('button', { name: /post notice/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/title and the notice text/i);
  fill();
  fireEvent.click(screen.getByLabelText('Chosen teams'));
  fireEvent.click(screen.getByRole('button', { name: /post notice/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/at least one team/i);
  expect(create).not.toHaveBeenCalled();
});

it('a failed post keeps the text and retries with the SAME request id', async () => {
  list.mockResolvedValue({ items: [], nextCursor: null });
  create.mockRejectedValueOnce(new ApiError(500, 'x', '/x'));
  const d = deferred<unknown>();
  create.mockReturnValueOnce(d.promise);
  wrap(<Announcements />);
  await screen.findByText(/no notices yet/i);
  fill();
  fireEvent.click(screen.getByRole('button', { name: /post notice/i }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByLabelText('Title')).toHaveValue('Team lunch');
  fireEvent.click(screen.getByRole('button', { name: /post notice/i }));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  expect(create.mock.calls[0][0].clientRequestId).toBe('req-fixed-0001');
  expect(create.mock.calls[1][0].clientRequestId).toBe('req-fixed-0001');
  expect(screen.getByRole('button', { name: /posting/i })).toBeDisabled();
  d.resolve({ announcement: notice, replay: false });
  await waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue(''));
});

it('builds the multipart body and the read label', () => {
  const f = announcementForm({
    clientRequestId: 'r1', title: ' T ', body: ' B ', audience: 'teams', teams: ['sales', 'hr'], pinned: true, file: null,
  });
  expect(f.get('title')).toBe('T');
  expect(f.get('teams')).toBe('sales,hr');
  expect(f.get('pinned')).toBe('true');
  expect(f.get('file')).toBeNull();
  expect(readLabel({ readCount: 3, audienceCount: 5 })).toBe('Read by 3 / 5');
});
