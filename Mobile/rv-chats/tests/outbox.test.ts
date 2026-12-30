/** Unsent messages kept on the phone (src/lib/outbox.ts, src/lib/keptFiles.ts). */
import {
  addUnsent, AUTO_SEND_MS, cleanOutbox, clearOutbox, getUnsent, KEEP_MS, loadOutbox, removeUnsent, resetOutbox, sendsByItself, setRefused,
  setUnsentFiles, TOO_OLD, unsentIn, unsentMessage, unsentOf, unsentWarning, type Unsent,
} from '../src/lib/outbox';
import { anyFileGone, dropKept, keepFiles, keptFolder, safeName, sweepKept } from '../src/lib/keptFiles';

// A small disk in memory, enough for keptFiles.
const mockDisk = new Map<string, string>();
let mockFull = false;
jest.mock('expo-file-system', () => {
  const join = (parts: (string | { uri: string })[]) => parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
  class File {
    uri: string;
    constructor(...p: (string | { uri: string })[]) { this.uri = join(p); }
    get name() { return this.uri.split('/').pop()!; }
    get exists() { return mockDisk.has(this.uri); }
    async copy(to: File) {
      if (mockFull || !this.exists) throw new Error('cannot copy');
      mockDisk.set(to.uri, mockDisk.get(this.uri)!);
    }
    delete() { mockDisk.delete(this.uri); }
  }
  class Directory {
    uri: string;
    constructor(...p: (string | { uri: string })[]) { this.uri = join(p); }
    get name() { return this.uri.split('/').pop()!; }
    get exists() { return [...mockDisk.keys()].some((k) => k.startsWith(`${this.uri}/`)); }
    create() {}
    delete() { for (const k of [...mockDisk.keys()]) if (k.startsWith(`${this.uri}/`)) mockDisk.delete(k); }
    list() {
      const names = new Set([...mockDisk.keys()].filter((k) => k.startsWith(`${this.uri}/`)).map((k) => k.slice(this.uri.length + 1).split('/')[0]));
      return [...names].map((n) => new Directory(this, n));
    }
  }
  return { File, Directory, Paths: { document: { uri: 'file:///docs' }, cache: { uri: 'file:///cache' } } };
});

let file: string | null = null;
const backend = { read: async () => file, write: async (j: string) => void (file = j) };
/** The app is closed and opened again. */
const restart = async () => {
  resetOutbox(backend);
  await loadOutbox();
};

const unsent = (clientId: string, x: Partial<Unsent> = {}, input: Partial<Unsent['input']> = {}): Unsent => ({
  userId: 'anu', channelId: 'c1', input: { text: `text ${clientId}`, clientId, mentions: [], threadRoot: null, quoteId: null, files: [], ...input },
  sender: null, quote: null, createdAt: new Date().toISOString(), ...x,
});

beforeEach(() => {
  file = null;
  mockDisk.clear();
  mockFull = false;
  resetOutbox(backend);
});

test('a message survives closing the app, with the same clientId and its thread, quote and mentions', async () => {
  await addUnsent(unsent('m1', {}, { mentions: ['ravi'], threadRoot: 'root', quoteId: 'q1' }));
  await restart();
  expect(getUnsent('m1')?.input).toMatchObject({ clientId: 'm1', text: 'text m1', mentions: ['ravi'], threadRoot: 'root', quoteId: 'q1' });
  expect(unsentIn('anu', 'c1', 'root')).toHaveLength(1);
  expect(unsentIn('anu', 'c1', null)).toHaveLength(0);
});

test('order is kept: saved ones first, then those written before the file was read', async () => {
  await addUnsent(unsent('m1'));
  await addUnsent(unsent('m2'));
  resetOutbox(backend);
  const saving = addUnsent(unsent('m3')); // before the file has been read
  await saving;
  expect(unsentOf('anu').map((u) => u.input.clientId)).toEqual(['m1', 'm2', 'm3']);
  expect(JSON.parse(file!)).toHaveLength(3);
});

test('a sent message is gone after a restart; removing it before the file is read works too', async () => {
  await addUnsent(unsent('m1'));
  await addUnsent(unsent('m2'));
  await removeUnsent('m1');
  await restart();
  expect(unsentOf('anu').map((u) => u.input.clientId)).toEqual(['m2']);
  resetOutbox(backend);
  void removeUnsent('m2');
  await loadOutbox();
  expect(unsentOf('anu')).toEqual([]);
});

test('signing out deletes that account’s messages and files, not another account’s', async () => {
  mockDisk.set('file:///docs/kept-files/k1/a.pdf', 'A');
  await addUnsent(unsent('m1', {}, { files: [{ uri: 'file:///docs/kept-files/k1/a.pdf', name: 'a.pdf', mime: 'application/pdf' }] }));
  await addUnsent(unsent('m2', { userId: 'ravi' }));
  expect(unsentWarning('anu')).toMatch(/One message/);
  await clearOutbox('anu');
  expect(mockDisk.size).toBe(0);
  expect(unsentWarning('anu')).toBe('');
  await restart();
  expect(unsentOf('anu')).toEqual([]);
  expect(unsentOf('ravi')).toHaveLength(1);
});

test('a refusal is remembered, so a restart does not send it again by itself', async () => {
  await addUnsent(unsent('m1'));
  await setRefused('m1', 'Only group admins can write here');
  await restart();
  const u = getUnsent('m1')!;
  expect(sendsByItself(u)).toBe(false);
  expect(unsentMessage(u, 'failed').failReason).toBe('Only group admins can write here');
  await setRefused('m1', null);
  expect(sendsByItself(getUnsent('m1')!)).toBe(true);
});

test('an old message waits for a tap; a very old one is dropped', () => {
  const now = Date.now();
  const at = (ms: number) => new Date(now - ms).toISOString();
  const old = unsent('m1', { createdAt: at(AUTO_SEND_MS + 1000) });
  expect(sendsByItself(old, now)).toBe(false);
  expect(unsentMessage(old, 'failed', now).failReason).toBe(TOO_OLD);
  expect(cleanOutbox([old, unsent('m2', { createdAt: at(KEEP_MS + 1000) })], now)).toHaveLength(1);
});

test('a damaged file, or a disk that cannot be written, never throws', async () => {
  file = '{half';
  await restart();
  expect(unsentOf('anu')).toEqual([]);
  expect(cleanOutbox([null, {}, { userId: 'a', channelId: 'c', input: { clientId: 'x' } }, unsent('ok')], Date.now())).toHaveLength(1);
  resetOutbox({ read: async () => null, write: async () => { throw new Error('disk full'); } });
  await expect(addUnsent(unsent('m1'))).resolves.toBeUndefined();
  expect(getUnsent('m1')).toBeTruthy();
});

test('the bubble is mine even before the staff list has loaded', () => {
  expect(unsentMessage(unsent('m1'), 'sending')).toMatchObject({ id: 'local-m1', clientId: 'm1', pending: 'sending', sender: { id: 'anu' } });
});

describe('files that wait', () => {
  const pdf = { uri: 'file:///cache/x/Bill 1.pdf', name: 'Bill 1.pdf', mime: 'application/pdf', size: 3 };

  test('are copied out of the cache, keep their real name, and go when the message is sent', async () => {
    mockDisk.set(pdf.uri, 'PDF');
    await addUnsent(unsent('m1', {}, { files: [pdf] }));
    const kept = (await keepFiles([pdf]))!;
    expect(kept[0]).toMatchObject({ name: 'Bill 1.pdf', size: 3 });
    expect(keptFolder(kept[0].uri)).toBeTruthy();
    expect(setUnsentFiles('m1', kept)).toBe(true);
    mockDisk.delete(pdf.uri); // Android empties the cache
    expect(anyFileGone(kept)).toBe(false);
    await removeUnsent('m1');
    expect(mockDisk.size).toBe(0);
  });

  test('a full phone: no half set of copies, and the message keeps its first files', async () => {
    mockDisk.set(pdf.uri, 'PDF');
    expect(await keepFiles([pdf, { ...pdf, uri: 'file:///cache/gone.pdf' }])).toBeNull();
    expect([...mockDisk.keys()]).toEqual([pdf.uri]);
  });

  test('tidying up removes only copies nobody needs, and never a file that is not ours', () => {
    mockDisk.set('file:///docs/kept-files/k1/a.pdf', 'A');
    mockDisk.set('file:///docs/kept-files/k2/b.pdf', 'B');
    sweepKept(['file:///docs/kept-files/k1/a.pdf', 'file:///cache/z.pdf']);
    expect([...mockDisk.keys()]).toEqual(['file:///docs/kept-files/k1/a.pdf']);
    dropKept([{ uri: 'file:///cache/kept.pdf' }]);
    expect(mockDisk.size).toBe(1);
  });

  test('names are safe as a path', () => {
    expect(safeName('../../etc/passwd')).toBe('_.._etc_passwd');
    expect(safeName('ബിൽ.pdf')).toBe('_.pdf');
    expect(safeName('..')).toBe('file');
  });
});

test('@all, @team and linked orders survive closing the app, so a retry sends the same message', async () => {
  const refs = [{ type: 'order', code: 'AB-1', id: 'o1' }];
  await addUnsent(unsent('m1', { refs }, { mentionAll: true, mentionTeams: ['sales'], orderIds: ['o1'] }));
  await addUnsent(unsent('m2'));
  await restart();
  expect(getUnsent('m1')?.input).toMatchObject({ mentionAll: true, mentionTeams: ['sales'], orderIds: ['o1'] });
  expect(unsentMessage(getUnsent('m1')!, 'failed')).toMatchObject({ mentionAll: true, mentionTeams: ['sales'], refs });
  expect(getUnsent('m2')?.input.mentionAll).toBeUndefined();
  expect(cleanOutbox([{ ...unsent('m3'), input: { ...unsent('m3').input, mentionAll: 'yes' } }], Date.now())[0].input.mentionAll).toBeUndefined();
});
