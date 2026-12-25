/** Sending what is waiting (src/chat/deliver.ts): once, in order, as the right person. */
import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '../src/api/http';
import { deliver, FILE_GONE, keepSending, RESEND_AFTER_MS, sendAgain, sendNew, sendUnsent, setActiveSender, withUnsent } from '../src/chat/deliver';
import { addUnsent, getUnsent, loadOutbox, resetOutbox, unsentOf, type Unsent } from '../src/lib/outbox';
import { keys, type Timeline } from '../src/state/keys';
import { msg, person } from './fixtures';

const mockSend = jest.fn();
jest.mock('../src/api', () => ({ api: { send: (...a: unknown[]) => mockSend(...a) } }));
jest.mock('../src/settings/sounds', () => ({ playSound: jest.fn() }));
const mockGone = jest.fn(() => false);
jest.mock('../src/lib/keptFiles', () => ({
  anyFileGone: () => mockGone(), dropKept: jest.fn(), isKept: () => true, keepFiles: jest.fn(), sweepKept: jest.fn(), currentPlace: (f: unknown) => f,
}));

let file: string | null = null;
const backend = { read: async () => file, write: async (j: string) => void (file = j) };
const unsent = (clientId: string, x: Partial<Unsent> = {}, input: Partial<Unsent['input']> = {}): Unsent => ({
  userId: 'anu', channelId: 'c1', input: { text: `text ${clientId}`, clientId, mentions: [], threadRoot: null, quoteId: null, files: [], ...input },
  sender: null, quote: null, createdAt: new Date().toISOString(), ...x,
});
const offline = () => new ApiError('No internet', 0, 'OFFLINE');
const reply = (clientId: string, seq = 9) => ({ message: msg({ id: `srv-${clientId}`, clientId, seq, sender: person('anu', 'Anu') }), thread: null });
const sentIds = () => mockSend.mock.calls.map((c) => c[1].clientId);

let qc: QueryClient;
const timeline = () => qc.getQueryData<Timeline>(keys.timeline('c1'))!.messages;
beforeEach(() => {
  file = null;
  resetOutbox(backend);
  mockSend.mockReset();
  mockGone.mockReturnValue(false);
  setActiveSender('anu');
  qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  qc.setQueryData<Timeline>(keys.timeline('c1'), { messages: [], nextBefore: null });
});
afterEach(() => qc.clear());

test('offline, app closed, opened again: sent once with the same clientId, and forgotten', async () => {
  mockSend.mockRejectedValueOnce(offline());
  await addUnsent(unsent('m1'));
  expect(await deliver(qc, 'm1')).toBe('later');
  expect(timeline()[0]).toMatchObject({ clientId: 'm1', pending: 'failed' });

  resetOutbox(backend); // the app starts again
  mockSend.mockImplementation(async (_c, i) => reply(i.clientId));
  await sendUnsent(qc, 'anu');
  await sendUnsent(qc, 'anu'); // the feed connects again
  expect(sentIds()).toEqual(['m1', 'm1']);
  expect(timeline()).toHaveLength(1);
  expect(timeline()[0]).toMatchObject({ id: 'srv-m1' });
  expect(timeline()[0].pending).toBeUndefined();
  expect(JSON.parse(file!)).toEqual([]);
});

test('a refusal is shown with its reason and never loops; a tap tries again', async () => {
  mockSend.mockRejectedValue(new ApiError('Only group admins can write here', 403));
  await addUnsent(unsent('m1'));
  await sendUnsent(qc, 'anu');
  await sendUnsent(qc, 'anu');
  resetOutbox(backend);
  await sendUnsent(qc, 'anu');
  expect(mockSend).toHaveBeenCalledTimes(1);
  expect(timeline()[0]).toMatchObject({ pending: 'failed', failReason: 'Only group admins can write here' });

  mockSend.mockImplementation(async (_c, i) => reply(i.clientId));
  await sendAgain(qc, 'm1');
  expect(mockSend).toHaveBeenCalledTimes(2);
  expect(unsentOf('anu')).toEqual([]);
});

test('sent as the person who wrote it, and nobody else’s waiting messages go', async () => {
  await addUnsent(unsent('a1'));
  await addUnsent(unsent('r1', { userId: 'ravi' }));
  mockSend.mockImplementation(async (_c, i) => reply(i.clientId));
  await sendUnsent(qc, 'anu');
  expect(mockSend.mock.calls).toEqual([['c1', expect.objectContaining({ clientId: 'a1' }), 'anu']]);
  expect(unsentOf('ravi')).toHaveLength(1);
});

test('the account is switched while a message is on its way: it stays with its writer and off the new screens', async () => {
  await addUnsent(unsent('m1'));
  await addUnsent(unsent('m2'));
  mockSend.mockImplementation(async () => {
    setActiveSender('ravi');
    qc.setQueryData<Timeline>(keys.timeline('c1'), { messages: [], nextBefore: null });
    throw new ApiError('Not sent: you switched to another account.', 0, 'OTHER_ACCOUNT');
  });
  await sendUnsent(qc, 'anu');
  expect(mockSend).toHaveBeenCalledTimes(1);
  expect(timeline()).toEqual([]);
  expect(unsentOf('anu')).toHaveLength(2);
});

test('when one cannot go, later ones in that chat wait; other chats go on', async () => {
  for (const u of [unsent('m1'), unsent('m2'), unsent('m3', { channelId: 'c2' })]) await addUnsent(u);
  mockSend.mockImplementation(async (c, i) => {
    if (c === 'c1') throw offline();
    return reply(i.clientId);
  });
  await sendUnsent(qc, 'anu');
  expect(sentIds()).toEqual(['m1', 'm3']);
  expect(getUnsent('m2')).toBeTruthy();
});

test('the same message is never on its way twice (a tap while the feed is sending it)', async () => {
  let done!: (v: unknown) => void;
  mockSend.mockReturnValue(new Promise((r) => (done = r)));
  sendNew(qc, unsent('m1'));
  const flush = sendUnsent(qc, 'anu');
  const tap = sendAgain(qc, 'm1');
  await Promise.all([flush, tap]);
  expect(mockSend).toHaveBeenCalledTimes(1);
  done(reply('m1'));
  await new Promise((r) => setTimeout(r, 0));
  expect(unsentOf('anu')).toEqual([]);
});

test('a file that is gone from the phone is said plainly, not retried as "no internet" for ever', async () => {
  mockGone.mockReturnValue(true);
  await addUnsent(unsent('m1', {}, { files: [{ uri: 'file:///cache/a.pdf', name: 'a.pdf', mime: 'application/pdf' }] }));
  await sendUnsent(qc, 'anu');
  await sendUnsent(qc, 'anu');
  expect(mockSend).not.toHaveBeenCalled();
  expect(timeline()[0].failReason).toBe(FILE_GONE);
});

test('opening a chat shows its waiting messages; one the server already has is not shown twice', async () => {
  await addUnsent(unsent('m1'));
  await addUnsent(unsent('m2'));
  await addUnsent(unsent('t1', {}, { threadRoot: 'root' }));
  await loadOutbox();
  const page = [msg({ id: 'srv', clientId: 'm1', seq: 3 })];
  const shown = withUnsent(page, 'anu', 'c1', null);
  expect(shown.map((m) => [m.id, m.pending])).toEqual([['srv', undefined], ['local-m2', 'failed']]);
  expect(getUnsent('m1')).toBeUndefined();
  expect(withUnsent([], 'anu', 'c1', 'root').map((m) => m.clientId)).toEqual(['t1']);
  expect(withUnsent([], 'ravi', 'c1', null)).toEqual([]);
});

describe('a send fails while the live feed stays connected (no reconnect to wait for)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

  test('it goes by itself a little later, once', async () => {
    const stop = keepSending(qc, 'anu');
    await pass(0);
    mockSend.mockRejectedValueOnce(offline());
    sendNew(qc, unsent('m1'));
    await pass(0);
    expect(timeline()[0].pending).toBe('failed');
    mockSend.mockImplementation(async (_c, i) => reply(i.clientId));
    await pass(RESEND_AFTER_MS[0]);
    await pass(10 * RESEND_AFTER_MS[5]);
    expect(sentIds()).toEqual(['m1', 'm1']);
    expect(timeline()).toHaveLength(1);
    expect(timeline()[0].pending).toBeUndefined();
    stop();
  });

  test('a long outage is tried less and less often, and a refused message not at all', async () => {
    mockSend.mockImplementation(async (_c, i) => {
      throw i.clientId === 'no' ? new ApiError('Only group admins can write here', 403) : offline();
    });
    await addUnsent(unsent('no', { channelId: 'c2' }));
    await addUnsent(unsent('m1'));
    const stop = keepSending(qc, 'anu');
    await pass(60 * 60_000);
    expect(sentIds().filter((x) => x === 'no')).toHaveLength(1);
    const tries = sentIds().filter((x) => x === 'm1').length;
    expect(tries).toBeGreaterThan(8);
    expect(tries).toBeLessThan(25);
    stop();
    await pass(60 * 60_000);
    expect(sentIds().filter((x) => x === 'm1')).toHaveLength(tries);
  });
});
