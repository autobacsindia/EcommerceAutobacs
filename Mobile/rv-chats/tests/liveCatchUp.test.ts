/** What is read again after the live feed was down, and after an edit or a delete (src/live/useChatLive.ts). */
import { QueryClient } from '@tanstack/react-query';
import { applyEvent, catchUp } from '../src/live/useChatLive';
import { deletedGroupLine } from '../src/lib/channels';
import { keys } from '../src/state/keys';
import { msg, person } from './fixtures';

jest.mock('../src/api', () => ({ api: {}, API_URL: '', http: {} }));

let qc: QueryClient;
const stale = (key: readonly unknown[]) => qc.getQueryState(key)?.isInvalidated;
beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  for (const k of [keys.channels, keys.mentions, keys.starred, keys.threads, keys.pins('c1'), keys.timeline('c1'), keys.thread('r1')]) qc.setQueryData(k, []);
});
afterEach(() => qc.clear());

test('after the phone was asleep, mentions, starred, threads and pins are read again too', () => {
  catchUp(qc);
  for (const k of [keys.channels, keys.mentions, keys.starred, keys.threads, keys.pins('c1'), keys.timeline('c1'), keys.thread('r1')]) expect(stale(k)).toBe(true);
});

test('a deleted message leaves the pins and the mentions', () => {
  qc.setQueryData(keys.timeline('c1'), { messages: [msg({ id: 'x' })], nextBefore: null });
  applyEvent(qc, { type: 'message_deleted', channelId: 'c1', messageId: 'x' }, 'me');
  expect([stale(keys.pins('c1')), stale(keys.mentions)]).toEqual([true, true]);
});

test('only the company admin reads the chat again after an edit (for its earlier versions)', () => {
  const edit = () => {
    qc.setQueryData(keys.timeline('c1'), { messages: [msg({ id: 'x' })], nextBefore: null });
    applyEvent(qc, { type: 'message_edited', channelId: 'c1', message: msg({ id: 'x', text: 'new' }) }, 'me');
    return stale(keys.timeline('c1'));
  };
  qc.setQueryData(keys.people, [person('me', 'Me')]);
  expect(edit()).toBe(false);
  qc.setQueryData(keys.people, [person('me', 'Me', { role: 'admin' })]);
  expect(edit()).toBe(true);
});

test('a deleted group says how many people, when, and who deleted it', () => {
  expect(deletedGroupLine({ memberCount: 1, deletedAt: '2026-12-03T20:00:00.000Z', deletedBy: 'Anu' })).toBe('1 person · deleted 4 Dec 2026 by Anu');
  expect(deletedGroupLine({ memberCount: 5, deletedAt: null, deletedBy: null })).toBe('5 people');
});
