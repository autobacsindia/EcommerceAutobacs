import type { Channel, Message, Person } from '../src/api/types';

export const person = (id: string, name: string, x: Partial<Person> = {}): Person => ({
  id, name, role: 'staff', team: 'sales', teamLabel: 'Sales', isHead: false, avatarUrl: '', ...x,
});

let n = 0;
export function msg(x: Partial<Message> = {}): Message {
  n += 1;
  const seq = x.seq ?? n;
  return {
    id: `m${n}`, channelId: 'c1', seq, kind: 'user', text: `hello ${n}`, deleted: false, sender: person('u2', 'Priya Nair'),
    clientId: null, attachments: [], mentions: [], mentionTeams: [], mentionAll: false, quote: null, forwarded: null,
    reactions: [], pinned: null, createdAt: '2026-12-01T06:30:00.000Z', edited: false, editableUntil: null,
    threadRoot: null, activitySeq: seq, replyCount: 0, lastReply: null, ...x,
  };
}

export function chan(x: Partial<Channel> = {}): Channel {
  return {
    id: 'c1', kind: 'dm', key: null, name: 'Priya Nair', description: '', team: null, system: false, partner: null,
    memberCount: null, canManageMembers: false, lastMessageSeq: 5, lastMessageAt: '2026-12-01T06:30:00.000Z',
    lastPreview: { by: 'Priya Nair', mine: false, text: 'hi', deleted: false }, lastReadSeq: 5, unread: 0,
    notify: 'all', unreadMentions: 0, ...x,
  };
}
