import { createChatApi } from '../src/api/chat';
import type { Http } from '../src/api/http';
import type { Message, Person } from '../src/api/types';
import { canAskSeen, quoteOf, seenSummary } from '../src/lib/quote';

const person = (id: string, name: string): Person => ({ id, name, role: 'staff', team: 'sales', teamLabel: 'Sales', isHead: false, avatarUrl: '' });
const sam = person('me', 'Sam');
const ravi = person('ravi', 'Ravi');
const anu = person('anu', 'Anu');
const msg = (over: Partial<Message> = {}): Message => ({
  id: 'm1', channelId: 'c1', seq: 4, kind: 'user', text: 'Stock check please', deleted: false, sender: sam, clientId: null,
  attachments: [], mentions: [], mentionTeams: [], mentionAll: false, quote: null, forwarded: null, reactions: [], pinned: null,
  createdAt: '2026-12-01T05:00:00Z', edited: false, editableUntil: null, threadRoot: null, activitySeq: null, replyCount: 0, lastReply: null,
  ...over,
});

describe('quote-reply', () => {
  it('quotes the words without formatting markers, and who said them', () => {
    expect(quoteOf(msg({ text: '*Ship* {c:red}today{/c}', sender: ravi }))).toEqual({ id: 'm1', seq: 4, by: 'Ravi', preview: 'Ship today', deleted: false });
  });

  it('a long message is cut short; a photo with no words still says something', () => {
    expect(quoteOf(msg({ text: 'x'.repeat(500) })).preview).toHaveLength(140);
    expect(quoteOf(msg({ text: '', attachments: [{ url: 'u', kind: 'image', name: 'a.jpg', mime: 'image/jpeg', size: 1 }] })).preview).toBe('Photo or file');
  });

  it('sends quoteId to the existing send route (JSON and with files)', async () => {
    const calls: { path: string; body?: unknown; form?: FormData }[] = [];
    const http = {
      post: (path: string, body?: unknown) => (calls.push({ path, body }), Promise.resolve({ message: {}, thread: null })),
      upload: (path: string, form: FormData) => (calls.push({ path, form }), Promise.resolve({ message: {}, thread: null })),
      get: (path: string) => (calls.push({ path }), Promise.resolve({ messageId: 'm1', seen: [], notSeen: [] })),
    } as unknown as Http;
    const api = createChatApi(http, async () => new Blob());
    await api.send('c1', { text: 'yes', clientId: 'cid-12345678', quoteId: 'm1' });
    await api.send('c1', { text: 'no quote', clientId: 'cid-12345679', quoteId: null });
    await api.send('c1', { text: '', clientId: 'cid-12345670', quoteId: 'm1', files: [{ uri: 'file:///a.jpg', name: 'a.jpg', mime: 'image/jpeg' }] });
    await api.seenBy('m 1');
    expect(calls[0].body).toEqual({ text: 'yes', clientId: 'cid-12345678', quoteId: 'm1' });
    expect(calls[1].body).toEqual({ text: 'no quote', clientId: 'cid-12345679' });
    expect(calls[2].form?.get('quoteId')).toBe('m1');
    expect(calls[3].path).toBe('/chat/messages/m%201/seen');
  });
});

describe('Seen by', () => {
  it('offered on my own sent top-level messages only', () => {
    expect(canAskSeen(msg(), 'me')).toBe(true);
    expect(canAskSeen(msg({ sender: ravi }), 'me')).toBe(false);
    expect(canAskSeen(msg({ threadRoot: 'r1' }), 'me')).toBe(false);
    expect(canAskSeen(msg({ pending: 'sending' }), 'me')).toBe(false);
    expect(canAskSeen(msg({ deleted: true }), 'me')).toBe(false);
    expect(canAskSeen(msg({ kind: 'system' }), 'me')).toBe(false);
  });

  it('one-to-one: Seen / Not seen yet', () => {
    expect(seenSummary({ messageId: 'm1', seen: [ravi], notSeen: [] }, true).title).toBe('Seen');
    expect(seenSummary({ messageId: 'm1', seen: [], notSeen: [ravi] }, true).title).toBe('Not seen yet');
  });

  it('group: counts and names both lists', () => {
    const s = seenSummary({ messageId: 'm1', seen: [ravi], notSeen: [anu] }, false);
    expect(s.title).toBe('Seen by 1 of 2');
    expect(s.body).toBe('Seen: Ravi\n\nNot yet: Anu');
    expect(seenSummary({ messageId: 'm1', seen: [ravi, anu], notSeen: [] }, false).title).toBe('Seen by everyone');
  });
});
