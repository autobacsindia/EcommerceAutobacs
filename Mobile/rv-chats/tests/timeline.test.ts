import { MAX_VIDEO_BYTES, recordVideoSeconds } from '../src/lib/files';
import { sortChannels } from '../src/lib/channels';
import { applySeen, applyToThread, applyToTimeline, bumpChannel, forgetHidden, mergeRefetch, rememberHidden, sortTimeline, tickFor, totalUnread, upsert } from '../src/lib/timeline';
import { chan, msg, person } from './fixtures';
import { chatUnread } from '../src/lib/format';

describe('timeline', () => {
  test('a new message is added once, in order — the same event twice changes nothing', () => {
    const a = msg({ seq: 1 });
    const b = msg({ seq: 2 });
    const ev = { type: 'message' as const, channelId: 'c1', message: b };
    const once = applyToTimeline([a], ev);
    expect(once.map((m) => m.id)).toEqual([a.id, b.id]);
    expect(applyToTimeline(once, ev).map((m) => m.id)).toEqual([a.id, b.id]);
  });

  test('my pending send is replaced by the server copy (matched by clientId), never doubled', () => {
    const pending = msg({ id: 'local-x', clientId: 'cid-123456', seq: 0, activitySeq: null, pending: 'sending' });
    const list = upsert([msg({ seq: 1 })], pending);
    const server = msg({ id: 'real', clientId: 'cid-123456', seq: 2 });
    const after = applyToTimeline(list, { type: 'message', channelId: 'c1', message: server });
    expect(after.filter((m) => m.clientId === 'cid-123456')).toHaveLength(1);
    expect(after[after.length - 1]).toMatchObject({ id: 'real' });
    expect(after[after.length - 1].pending).toBeUndefined();
  });

  test('pending messages stay at the bottom until confirmed', () => {
    const p = msg({ seq: 0, activitySeq: null, pending: 'sending', clientId: 'p-12345678' });
    const sorted = sortTimeline([p, msg({ seq: 9 }), msg({ seq: 3 })]);
    expect(sorted.map((m) => m.seq)).toEqual([3, 9, 0]);
  });

  test('a thread reply does not appear in the timeline; its root moves to the bottom', () => {
    const root = msg({ seq: 1, activitySeq: 1 });
    const other = msg({ seq: 2 });
    const reply = msg({ seq: 3, threadRoot: root.id, activitySeq: null });
    const movedRoot = { ...root, activitySeq: 3, replyCount: 1 };
    const after = applyToTimeline([root, other], { type: 'message', channelId: 'c1', message: reply, thread: movedRoot });
    expect(after.map((m) => m.id)).toEqual([other.id, root.id]);
    expect(after[1].replyCount).toBe(1);
  });

  test('delete empties the message; reactions replace the list; unknown ids change nothing', () => {
    const a = msg({ text: 'secret', attachments: [{ url: '/x', kind: 'file', name: 'x.pdf', mime: 'application/pdf', size: 1 }] });
    const del = applyToTimeline([a], { type: 'message_deleted', channelId: 'c1', messageId: a.id });
    expect(del[0]).toMatchObject({ deleted: true, text: '', attachments: [] });
    expect(del[0].deletedByAdmin).toBeUndefined();
    expect(applyToTimeline([a], { type: 'message_deleted', channelId: 'c1', messageId: a.id, byAdmin: true })[0]).toMatchObject({ deletedByAdmin: true, text: '' });
    const r = applyToTimeline([a], { type: 'message_reactions', channelId: 'c1', messageId: a.id, threadRoot: null, reactions: [{ emoji: '👍', count: 1, userIds: ['u1'] }] });
    expect(r[0].reactions).toHaveLength(1);
    const list = [a];
    expect(applyToTimeline(list, { type: 'message_deleted', channelId: 'c1', messageId: 'nope' })).toBe(list);
  });

  test('edits keep my starred flag (a broadcast does not carry it)', () => {
    const a = msg({ starred: true });
    const edited = { ...a, text: 'changed', edited: true, starred: undefined };
    const after = applyToTimeline([a], { type: 'message_edited', channelId: 'c1', message: edited });
    expect(after[0]).toMatchObject({ text: 'changed', starred: true });
  });

  test('thread replies: only for this thread, in seq order, de-duplicated', () => {
    const r1 = msg({ seq: 5, threadRoot: 'root' });
    const r2 = msg({ seq: 4, threadRoot: 'root' });
    let replies = applyToThread('root', [r1], { type: 'message', channelId: 'c1', message: r2 });
    replies = applyToThread('root', replies, { type: 'message', channelId: 'c1', message: r2 });
    expect(replies.map((m) => m.seq)).toEqual([4, 5]);
    expect(applyToThread('root', replies, { type: 'message', channelId: 'c1', message: msg({ threadRoot: 'other' }) })).toBe(replies);
  });
});

describe('chats list after a new message', () => {
  const me = 'u1';
  test('someone else in a chat I am not reading: one more unread, preview and time updated, moves up', () => {
    const list = [chan({ id: 'a', lastMessageSeq: 1 }), chan({ id: 'c1', lastMessageSeq: 5 })];
    const m = msg({ channelId: 'c1', seq: 6, text: 'new one', createdAt: '2026-12-01T09:00:00.000Z' });
    const after = bumpChannel(list, m, me, null);
    expect(after[1]).toMatchObject({ id: 'c1', unread: 1, lastMessageSeq: 6, lastPreview: { text: 'new one', mine: false } });
    expect(sortChannels(after)[0].id).toBe('c1');
  });

  test('my own message, or the chat I am reading: no unread', () => {
    const list = [chan({ lastMessageSeq: 5 })];
    expect(bumpChannel(list, msg({ seq: 6, sender: person(me, 'Me') }), me, null)[0].unread).toBe(0);
    expect(bumpChannel(list, msg({ seq: 6 }), me, { channelId: 'c1', view: 'chat' })[0].unread).toBe(0);
  });

  test('a replayed (old) event is not counted again', () => {
    const list = [chan({ lastMessageSeq: 6, unread: 1 })];
    expect(bumpChannel(list, msg({ seq: 6 }), me, null)).toBe(list);
  });

  test('a mention counts toward an "@ only" chat', () => {
    const list = [chan({ notify: 'mentions' })];
    const after = bumpChannel(list, msg({ seq: 6, mentions: [me] }), me, null);
    expect(after[0].unreadMentions).toBe(1);
    expect(totalUnread(after)).toBe(1);
  });

  test('total unread ignores "Off" chats and counts only mentions in "@ only" chats', () => {
    expect(totalUnread([chan({ unread: 3 }), chan({ id: 'b', unread: 4, notify: 'off' }), chan({ id: 'c', unread: 9, notify: 'mentions', unreadMentions: 2 })])).toBe(5);
  });
});

describe('read ticks', () => {
  test('tickFor: sending → clock, sent → ✓, read by the others → ✓✓; spaces never ✓✓', () => {
    expect(tickFor({ seq: 0, pending: 'sending' }, 10)).toBe('pending');
    expect(tickFor({ seq: 5 }, 4)).toBe('sent');
    expect(tickFor({ seq: 5 }, 5)).toBe('seen');
    expect(tickFor({ seq: 5 }, null)).toBe('sent');
    expect(tickFor({ seq: 5 }, undefined)).toBe('sent');
  });

  test('applySeen: a one-to-one read moves forward only; my own read and spaces change nothing; a group asks for a refetch', () => {
    const dm = chan({ id: 'd1', kind: 'dm', othersReadSeq: 3 });
    const space = chan({ id: 's1', kind: 'space', othersReadSeq: null });
    const group = chan({ id: 'g1', kind: 'dm', group: true, othersReadSeq: 0 });
    const list = [dm, space, group];
    const moved = applySeen(list, { channelId: 'd1', userId: 'u-other', seq: 7 }, 'me')!;
    expect(moved.find((c) => c.id === 'd1')!.othersReadSeq).toBe(7);
    expect(applySeen(moved, { channelId: 'd1', userId: 'u-other', seq: 5 }, 'me')).toBe(moved); // never backwards
    expect(applySeen(list, { channelId: 'd1', userId: 'me', seq: 9 }, 'me')).toBe(list);
    expect(applySeen(list, { channelId: 's1', userId: 'u-other', seq: 9 }, 'me')).toBe(list);
    expect(applySeen(list, { channelId: 'g1', userId: 'u-other', seq: 9 }, 'me')).toBeNull();
  });
});

describe('re-reading the newest page', () => {
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => msg({ id: `m${from + i}`, seq: from + i }));

  test('older pages already scrolled to are kept when the fresh page joins on to them', () => {
    const prev = { messages: range(1, 80), nextBefore: null };
    const page = { messages: [...range(42, 80), msg({ id: 'm81', seq: 81 })], nextBefore: 42 };
    const out = mergeRefetch(prev, page);
    expect(out.messages.map((m) => m.seq)).toEqual(range(1, 81).map((m) => m.seq));
    expect(out.nextBefore).toBeNull(); // still at the very start of the chat
  });

  test('a fresh copy of a message replaces the old one (an edit made while away)', () => {
    const prev = { messages: range(1, 60), nextBefore: 1 };
    const page = { messages: range(21, 60).map((m) => (m.id === 'm50' ? { ...m, text: 'edited', edited: true } : m)), nextBefore: 21 };
    const out = mergeRefetch(prev, page);
    expect(out.messages).toHaveLength(60);
    expect(out.messages.find((m) => m.id === 'm50')).toMatchObject({ text: 'edited' });
    expect(out.nextBefore).toBe(1);
  });

  test('more than a page arrived while away: the old list is dropped, never a hole in the middle', () => {
    const prev = { messages: range(1, 40), nextBefore: null };
    const page = { messages: range(101, 140), nextBefore: 101 };
    const out = mergeRefetch(prev, page);
    expect(out.messages.map((m) => m.seq)).toEqual(range(101, 140).map((m) => m.seq));
    expect(out.nextBefore).toBe(101);
  });

  test('a send still on its way (or failed) survives either way, at the bottom', () => {
    const failed = msg({ id: 'local-a', clientId: 'cid-aaaaaaaa', seq: 0, activitySeq: null, pending: 'failed' });
    const joined = mergeRefetch({ messages: [...range(1, 50), failed], nextBefore: null }, { messages: range(11, 50), nextBefore: 11 });
    expect(joined.messages[joined.messages.length - 1].id).toBe('local-a');
    const dropped = mergeRefetch({ messages: [...range(1, 5), failed], nextBefore: null }, { messages: range(101, 140), nextBefore: 101 });
    expect(dropped.messages[dropped.messages.length - 1].id).toBe('local-a');
    expect(dropped.messages).toHaveLength(41);
  });

  test('first load: just the page', () => {
    const page = { messages: range(1, 3), nextBefore: null };
    expect(mergeRefetch(undefined, page)).toEqual(page);
  });

  test('a link card arriving live is put on its message, in the timeline or its thread', () => {
    const card = { url: 'https://example.com', title: 'Example', description: '', site: 'example.com' };
    const list = [msg({ id: 'a', seq: 1 }), msg({ id: 'b', seq: 2 })];
    const out = applyToTimeline(list, { type: 'message_preview', channelId: 'c1', messageId: 'b', threadRoot: null, preview: card });
    expect(out.find((m) => m.id === 'b')?.preview).toEqual(card);
    expect(out.find((m) => m.id === 'a')?.preview).toBeUndefined();
    const replies = [msg({ id: 'r1', seq: 3, threadRoot: 'a' })];
    expect(applyToTimeline(list, { type: 'message_preview', channelId: 'c1', messageId: 'r1', threadRoot: 'a', preview: card })).toBe(list);
    expect(applyToThread('a', replies, { type: 'message_preview', channelId: 'c1', messageId: 'r1', threadRoot: 'a', preview: card })[0].preview).toEqual(card);
  });
});

describe('unread counts follow the tab a live message belongs to', () => {
  const me = 'u1';

  // Bug: live messages moved `unread`, but every badge reads `unreadChat` first
  // (the server sends it), so badges stood still until the list refreshed.
  test('a live message moves the Chat-tab count the badges read (unreadChat)', () => {
    const list = [chan({ lastMessageSeq: 5, unread: 2, unreadChat: 2, unreadUpdates: 0 })];
    const after = bumpChannel(list, msg({ seq: 6 }), me, null);
    expect(after[0]).toMatchObject({ unreadChat: 3, unreadUpdates: 0, unread: 3 });
    expect(chatUnread(after[0])).toBe(3);
    expect(totalUnread(after)).toBe(3);
  });

  test('my message sent from the website clears the Chat-tab count', () => {
    const list = [chan({ lastMessageSeq: 5, unread: 4, unreadChat: 3, unreadUpdates: 1 })];
    const after = bumpChannel(list, msg({ seq: 6, sender: person(me, 'Me') }), me, null);
    expect(after[0]).toMatchObject({ unreadChat: 0, unreadUpdates: 1, unread: 1, lastReadSeq: 6 });
  });

  test('an order update counts in the Order updates tab, not the chat', () => {
    const list = [chan({ lastMessageSeq: 5, unread: 1, unreadChat: 1, unreadUpdates: 0 })];
    const after = bumpChannel(list, msg({ seq: 6, kind: 'system', sender: null }), me, null);
    expect(after[0]).toMatchObject({ unreadChat: 1, unreadUpdates: 1, unread: 2 });
    // …and reading the Order updates tab reads it there only.
    const reading = bumpChannel(list, msg({ seq: 6, kind: 'system', sender: null }), me, { channelId: 'c1', view: 'updates' });
    expect(reading[0]).toMatchObject({ unreadChat: 1, unreadUpdates: 0, lastReadUpdatesSeq: 6 });
  });

  test('a thread reply is not a Chat-tab unread (the server counts it in Threads), but an @mention in it is', () => {
    const list = [chan({ lastMessageSeq: 5, unread: 0, unreadChat: 0, unreadMentions: 0 })];
    const after = bumpChannel(list, msg({ seq: 6, threadRoot: 'root1', mentions: [me] }), me, null);
    expect(after[0]).toMatchObject({ unreadChat: 0, unread: 0, unreadMentions: 1, lastMessageSeq: 6 });
  });

  // Bug: with a thread open, the whole chat counted as "being read".
  test('with a thread open, new messages in the main chat still count as unread', () => {
    const list = [chan({ lastMessageSeq: 5, unread: 0, unreadChat: 0 })];
    const thread = { channelId: 'c1', view: 'thread' as const, threadRoot: 'root1' };
    expect(bumpChannel(list, msg({ seq: 6 }), me, thread)[0]).toMatchObject({ unreadChat: 1, lastReadSeq: list[0].lastReadSeq });
    // A reply in that same thread is read.
    expect(bumpChannel(list, msg({ seq: 6, threadRoot: 'root1', mentions: [me] }), me, thread)[0].unreadMentions).toBe(0);
  });
});

describe('delete for me', () => {
  afterEach(forgetHidden);

  test('a hidden message does not come back when its thread moves, or from a page asked for before', () => {
    const root = msg({ seq: 1 });
    const other = msg({ seq: 2 });
    const reply = msg({ seq: 3, threadRoot: root.id });
    rememberHidden([root.id]);
    const list = [other];
    expect(applyToTimeline(list, { type: 'message', channelId: 'c1', message: reply, thread: root })).toBe(list);
    expect(applyToTimeline(list, { type: 'message_edited', channelId: 'c1', message: reply, thread: root })).toBe(list);
    expect(applyToTimeline(list, { type: 'message_deleted', channelId: 'c1', messageId: reply.id, thread: root })).toBe(list);
    expect(mergeRefetch(undefined, { messages: [root, other], nextBefore: null }).messages).toEqual([other]);
    forgetHidden();
    expect(applyToTimeline(list, { type: 'message', channelId: 'c1', message: reply, thread: root })).toHaveLength(2);
  });
});

test('a video recorded on Android is short enough to send (it ignores the quality setting)', () => {
  expect(recordVideoSeconds('ios')).toBe(120);
  // 20 Mbit/s is a high full-HD rate.
  expect((recordVideoSeconds('android') * 20_000_000) / 8).toBeLessThan(MAX_VIDEO_BYTES);
});

test('re-reading a chat: a send whose answer was lost shows as sent, not "Not sent"', () => {
  const lost = msg({ id: 'local-x', clientId: 'x', seq: 0, pending: 'failed' });
  const waiting = msg({ id: 'local-y', clientId: 'y', seq: 0, pending: 'failed' });
  const page = { messages: [msg({ id: 'srv-x', clientId: 'x', seq: 50 })], nextBefore: null };
  const out = mergeRefetch({ messages: [lost, waiting], nextBefore: null }, page);
  expect(out.messages.map((m) => m.id)).toEqual(['srv-x', 'local-y']);
});

test('a live edit carries no earlier versions, so the ones already on the admin’s phone stay', () => {
  const history = [{ text: 'old', editedAt: '2026-12-01T06:31:00.000Z' }];
  const had = msg({ id: 'e1', editHistory: history });
  const [m] = applyToTimeline([had], { type: 'message_edited', channelId: 'c1', message: { ...msg({ id: 'e1', seq: had.seq }), text: 'new' } });
  expect(m).toMatchObject({ text: 'new', editHistory: history });
});
