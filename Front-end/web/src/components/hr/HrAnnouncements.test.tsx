/** HR announcements screen: post (validated, not optimistic), edit, archive, seen report, form body. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import HrAnnouncements, { audienceLabel, checkDraft } from './HrAnnouncements';
import { announcementForm } from '@/lib/hr/api';
import { deferred, wrap } from './testUtils';

const listAnnouncements = jest.fn();
const createAnnouncement = jest.fn();
const updateAnnouncement = jest.fn();
const archiveAnnouncement = jest.fn();
const announcementSeen = jest.fn();
jest.mock('@/lib/hr/api', () => {
  const actual = jest.requireActual('@/lib/hr/api');
  return {
    HR_PAGE_SIZE: 25,
    announcementForm: actual.announcementForm,
    hrApi: {
      listAnnouncements: (...a: unknown[]) => listAnnouncements(...a),
      createAnnouncement: (...a: unknown[]) => createAnnouncement(...a),
      updateAnnouncement: (...a: unknown[]) => updateAnnouncement(...a),
      archiveAnnouncement: (...a: unknown[]) => archiveAnnouncement(...a),
      announcementSeen: (...a: unknown[]) => announcementSeen(...a),
      announcementFileUrl: jest.fn(),
      listEmployees: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
    },
  };
});

const post = {
  id: 'A1', title: 'Office closed 25 Dec', body: 'Merry Christmas', pinned: true, status: 'published' as const,
  publishedAt: '2026-12-20T05:00:00.000Z', editedAt: null, archivedAt: null, attachment: null, seenCount: 2,
  audience: { mode: 'teams' as const, teams: ['sales', 'accounts'], employees: [], people: [] },
};
const page = (items: unknown[]) => ({ items, nextCursor: null });

beforeEach(() => {
  [listAnnouncements, createAnnouncement, updateAnnouncement, archiveAnnouncement, announcementSeen].forEach((m) => m.mockReset());
});

it('labels the audience in plain words', () => {
  expect(audienceLabel({ mode: 'all', teams: [], employees: [], people: [] })).toBe('Everyone');
  expect(audienceLabel(post.audience)).toBe('GTM, Accounts');
  const people = ['Asha', 'Bina', 'Chitra', 'Devi'].map((name, i) => ({ id: String(i), name, team: 'sales' }));
  expect(audienceLabel({ mode: 'people', teams: [], employees: [], people })).toBe('4 people: Asha, Bina, Chitra…');
});

it('checks the form before sending', () => {
  const d = { title: 'T', body: 'B', pinned: false, mode: 'all' as const, teams: [], people: [] };
  expect(checkDraft(d, null)).toBeNull();
  expect(checkDraft({ ...d, title: ' ' }, null)).toMatch(/title/i);
  expect(checkDraft({ ...d, body: '' }, null)).toMatch(/text/i);
  expect(checkDraft({ ...d, mode: 'teams' }, null)).toMatch(/team/i);
  expect(checkDraft({ ...d, mode: 'people' }, null)).toMatch(/person/i);
  const big = { size: 11 * 1024 * 1024 } as File;
  expect(checkDraft(d, big)).toMatch(/10 MB/);
});

it('builds the multipart body: audience as JSON, file only when chosen', () => {
  const f = announcementForm({ title: 'T', body: 'B', pinned: true, audience: { mode: 'teams', teams: ['hr'] } });
  expect(Object.fromEntries(f.entries())).toEqual({ title: 'T', body: 'B', pinned: 'true', audience: '{"mode":"teams","teams":["hr"]}' });
  expect(announcementForm({ removeAttachment: true }).get('removeAttachment')).toBe('true');
});

it('lists posts and posts a new one only after the server answers', async () => {
  listAnnouncements.mockResolvedValue(page([post]));
  const d = deferred<unknown>();
  createAnnouncement.mockReturnValue(d.promise);
  wrap(<HrAnnouncements />);
  expect(await screen.findByText('Office closed 25 Dec')).toBeTruthy();
  expect(screen.getByText(/To: GTM, Accounts · Seen by 2/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /new announcement/i }));
  fireEvent.click(screen.getByRole('button', { name: /post announcement/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/add a title/i);
  expect(createAnnouncement).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Title'), { target: { value: ' Diwali bonus ' } });
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Paid with November salary' } });
  fireEvent.click(screen.getByLabelText('Chosen teams'));
  fireEvent.click(screen.getByLabelText('HR'));
  expect(screen.getByText(/sends one phone notification/i)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /post announcement/i }));
  await waitFor(() => expect(createAnnouncement).toHaveBeenCalledWith(expect.objectContaining({
    title: 'Diwali bonus', body: 'Paid with November salary', pinned: false, audience: { mode: 'teams', teams: ['hr'] },
  })));
  // Not optimistic: the form stays (busy) until the server answers.
  expect(screen.getByRole('button', { name: /saving/i })).toBeDisabled();
  d.resolve({ announcement: post });
  await waitFor(() => expect(screen.queryByRole('form', { name: /new announcement/i })).toBeNull());
});

it('edit says it will not notify again and sends only an update', async () => {
  listAnnouncements.mockResolvedValue(page([post]));
  updateAnnouncement.mockResolvedValue({ announcement: post });
  wrap(<HrAnnouncements />);
  fireEvent.click(await screen.findByRole('button', { name: /edit/i }));
  expect(screen.getByText(/does not send another phone notification/i)).toBeTruthy();
  expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Office closed 25 Dec');
  fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
  await waitFor(() => expect(updateAnnouncement).toHaveBeenCalledWith('A1', expect.objectContaining({ audience: { mode: 'teams', teams: ['sales', 'accounts'] } })));
  expect(createAnnouncement).not.toHaveBeenCalled();
});

it('archives, shows server errors, and shows who has not seen it', async () => {
  listAnnouncements.mockResolvedValue(page([post]));
  archiveAnnouncement.mockRejectedValueOnce(new Error('Only HR or an administrator can do this'));
  announcementSeen.mockResolvedValue({
    id: 'A1', audienceCount: 3, seenCount: 1, notSeenTotal: 2, seen: [],
    notSeen: [{ id: 'e1', name: 'Bob', team: 'sales', employeeCode: 'EMP-2' }, { id: 'e2', name: 'Carol', team: 'accounts', employeeCode: 'EMP-3' }],
  });
  wrap(<HrAnnouncements />);
  fireEvent.click(await screen.findByRole('button', { name: /archive/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/only hr/i);
  expect(archiveAnnouncement).toHaveBeenCalledWith('A1', true);

  fireEvent.click(screen.getByRole('button', { name: /who saw it/i }));
  expect(await screen.findByText('Seen by 1 of 3')).toBeTruthy();
  expect(screen.getByText('Bob')).toBeTruthy();
  expect(screen.getByText('Carol')).toBeTruthy();
});

it('empty state', async () => {
  listAnnouncements.mockResolvedValue(page([]));
  wrap(<HrAnnouncements />);
  expect(await screen.findByText(/no announcements yet/i)).toBeTruthy();
});
