/** Order updates live in their own tab, never in the chats (like the website's per-space tab). */
import { filterChannels, filterCounts, hasOrderUpdates, sortUpdates } from '../src/lib/channels';
import { badgeCount, chatUnread, isOrderUpdate, previewLine, updatesUnread } from '../src/lib/format';
import { totalUnread } from '../src/lib/timeline';
import { readLocally } from '../src/lib/readState';
import { pushTarget } from '../src/push/routes';
import { chan, msg } from './fixtures';

const ID = 'c'.repeat(24);

test('a team space with only new order updates is not "unread" in the chats', () => {
  const sales = chan({ id: 's', kind: 'space', key: 'team:sales', unread: 3, unreadChat: 0, unreadUpdates: 3 });
  expect(chatUnread(sales)).toBe(0);
  expect(badgeCount(sales)).toBe(0);
  expect(totalUnread([sales])).toBe(0);
  expect(filterChannels([sales], 'unread', '')).toEqual([]);
  expect(updatesUnread(sales)).toBe(3);
});

test('an older server without the split still counts everything as chat', () => {
  const c = chat(4);
  expect(chatUnread(c)).toBe(4);
  expect(updatesUnread(c)).toBe(0);
});
function chat(unread: number) {
  return chan({ id: 'x', kind: 'space', key: 'team:hr', unread });
}

test('the Order updates tab lists team spaces, new updates first, and counts spaces with new ones', () => {
  const list = [
    chan({ id: 'a', name: 'Accounts', kind: 'space', key: 'team:accounts', unreadUpdates: 0 }),
    chan({ id: 'o', name: 'Operations', kind: 'space', key: 'team:operations', unreadUpdates: 2 }),
    chan({ id: 'co', name: 'Team Report', kind: 'space', key: 'company' }),
    chan({ id: 'dm', name: 'Priya', kind: 'dm', key: null }),
  ];
  const shown = sortUpdates(filterChannels(list, 'updates', ''));
  expect(shown.map((c) => c.id)).toEqual(['o', 'a']);
  expect(filterCounts(list).updates).toBe(1);
  expect(hasOrderUpdates(list[2])).toBe(false);
});

test('automatic posts are the order updates; people\'s messages stay in the chat', () => {
  expect(isOrderUpdate(msg({ kind: 'system' }))).toBe(true);
  expect(isOrderUpdate(msg({ kind: 'user' }))).toBe(false);
});

test('a chat row whose newest message is an order update says so instead of quoting it', () => {
  const c = chan({ kind: 'space', lastPreview: { by: 'Autobacs updates', mine: false, text: 'Order #123 paid', deleted: false } });
  expect(previewLine(c)).toBe('📦 New order update');
});

test('reading the chat leaves order updates unread, and the other way round', () => {
  const c = chan({ id: 'z', unread: 5, unreadChat: 2, unreadUpdates: 3, unreadMentions: 1, lastReadSeq: 10 });
  const chatRead = readLocally(c, 20, 'chat');
  expect(chatRead).toMatchObject({ unreadChat: 0, unreadUpdates: 3, unread: 3, unreadMentions: 0, lastReadSeq: 20 });
  const updatesRead = readLocally(c, 20, 'updates');
  expect(updatesRead).toMatchObject({ unreadChat: 2, unreadUpdates: 0, unread: 2, unreadMentions: 1, lastReadSeq: 10, lastReadUpdatesSeq: 20 });
});

test('tapping an order-update notification opens the Order updates view of that space', () => {
  expect(pushTarget({ type: 'chat', channelId: ID, updates: true })).toEqual({ pathname: '/chat/[id]', params: { id: ID, view: 'updates' } });
  expect(pushTarget({ type: 'chat', channelId: ID })).toEqual({ pathname: '/chat/[id]', params: { id: ID } });
});
