import {
  DRAFT_TTL_MS, clearDraft, draftKey, flushDrafts, getDraft, loadDrafts, resetDrafts, sameDraft, setDraft, type DraftBackend,
} from '../src/lib/drafts';

function memoryDisk(initial: string | null = null) {
  let saved = initial;
  const disk: DraftBackend & { saved: () => string | null } = {
    read: jest.fn(async () => saved),
    write: jest.fn(async (json: string) => { saved = json; }),
    saved: () => saved,
  };
  return disk;
}

const KEY = draftKey('me', 'c1');
const file = { uri: 'file:///cache/p.jpg', name: 'p.jpg', mime: 'image/jpeg', size: 10 };

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('keys per person, chat and thread', () => {
  expect(draftKey('me', 'c1')).toBe('me:c1');
  expect(draftKey('me', 'c1', 'r1')).toBe('me:c1:t:r1');
  expect(draftKey('', 'c1')).toBe('');
});

test('a draft survives closing the app: saved to disk, read back on the next start', async () => {
  const disk = memoryDisk();
  resetDrafts(disk);
  await loadDrafts();
  setDraft(KEY, { text: 'call the courier', mentions: [{ id: 'u2', name: 'Priya Nair' }], files: [file] });
  jest.advanceTimersByTime(500);
  await Promise.resolve();
  expect(disk.write).toHaveBeenCalledTimes(1);

  resetDrafts(memoryDisk(disk.saved())); // app restarted
  await loadDrafts();
  expect(getDraft(KEY)).toMatchObject({ text: 'call the courier', mentions: [{ id: 'u2' }], files: [file] });
});

test('typing writes the file once after a pause, not on every letter', async () => {
  const disk = memoryDisk();
  resetDrafts(disk);
  await loadDrafts();
  for (const t of ['h', 'he', 'hel', 'hell', 'hello']) setDraft(KEY, { text: t, mentions: [], files: [] });
  jest.advanceTimersByTime(500);
  await Promise.resolve();
  expect(disk.write).toHaveBeenCalledTimes(1);
  expect(JSON.parse(disk.saved()!)[KEY].text).toBe('hello');
});

test('sending (clear) removes it; an empty box keeps nothing', async () => {
  resetDrafts(memoryDisk());
  await loadDrafts();
  setDraft(KEY, { text: 'x', mentions: [], files: [] });
  clearDraft(KEY);
  expect(getDraft(KEY)).toBeNull();
  setDraft(KEY, { text: '   ', mentions: [], files: [] });
  expect(getDraft(KEY)).toBeNull();
});

test('old drafts (30 days+) and broken entries are dropped on load', async () => {
  const now = Date.now();
  const stored = {
    [KEY]: { text: 'old', mentions: [], files: [], savedAt: now - DRAFT_TTL_MS - 1 },
    'me:c2': { text: 'fresh', mentions: [], files: [], savedAt: now },
    'me:c3': { nope: true },
  };
  resetDrafts(memoryDisk(JSON.stringify(stored)));
  await loadDrafts(now);
  expect(getDraft(KEY)).toBeNull();
  expect(getDraft('me:c2')?.text).toBe('fresh');
  expect(getDraft('me:c3')).toBeNull();
});

test('a corrupt file or a broken disk never throws — drafts still work for this session', async () => {
  resetDrafts({ read: async () => '{not json', write: async () => { throw new Error('disk full'); } });
  await expect(loadDrafts()).resolves.toBeUndefined();
  setDraft(KEY, { text: 'still here', mentions: [], files: [] });
  await expect(flushDrafts()).resolves.toBeUndefined();
  expect(getDraft(KEY)?.text).toBe('still here');
});

test('words typed before the file finished reading are not overwritten by it', async () => {
  const disk = memoryDisk(JSON.stringify({ [KEY]: { text: 'from disk', mentions: [], files: [], savedAt: Date.now() } }));
  resetDrafts(disk);
  setDraft(KEY, { text: 'typed just now', mentions: [], files: [] });
  await loadDrafts();
  expect(getDraft(KEY)?.text).toBe('typed just now');
});

// Bug: only the NUMBER of files and mentions was compared, so swapping one for
// another (same words) was never saved and the old one came back after a restart.
describe('sameDraft', () => {
  const f = (uri: string) => ({ uri, name: uri, mime: 'image/jpeg' }) as never;
  test('a swapped file or mention is a change', () => {
    const a = { text: 'hi', files: [f('a.jpg')], mentions: [{ id: 'u1', name: 'A' }] };
    expect(sameDraft(a, { ...a })).toBe(true);
    expect(sameDraft(a, { ...a, files: [f('b.jpg')] })).toBe(false);
    expect(sameDraft(a, { ...a, mentions: [{ id: 'u2', name: 'B' }] })).toBe(false);
    expect(sameDraft(a, { ...a, text: 'hi!' })).toBe(false);
  });
});

test('linked orders and chosen teams are kept in the draft; an order alone is worth keeping', async () => {
  let file: string | null = null;
  const b: DraftBackend = { read: async () => file, write: async (j) => void (file = j) };
  resetDrafts(b);
  await loadDrafts();
  setDraft('u:c', { text: '', files: [], mentions: [], mentionTeams: ['hr'], orders: [{ id: 'o1', code: 'AB-1' }] });
  await flushDrafts();
  resetDrafts(b);
  await loadDrafts();
  expect(getDraft('u:c')).toMatchObject({ mentionTeams: ['hr'], orders: [{ id: 'o1', code: 'AB-1' }] });
  setDraft('u:c', { text: '', files: [], mentions: [], orders: [] });
  expect(getDraft('u:c')).toBeNull();
});
