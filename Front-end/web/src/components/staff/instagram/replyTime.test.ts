import { instagramChatHref, isReplyUrgent, replyTimeText } from './replyTime';

const NOW = Date.parse('2026-12-28T06:00:00Z');
const inMin = (m: number) => new Date(NOW + m * 60_000).toISOString();

it('says how long is left, or that the time is over', () => {
  expect(replyTimeText(inMin(23 * 60 + 59), NOW)).toBe('23 h left to reply');
  expect(replyTimeText(inMin(60), NOW)).toBe('1 h left to reply');
  expect(replyTimeText(inMin(59), NOW)).toBe('59 min left to reply');
  expect(replyTimeText(new Date(NOW + 5_000).toISOString(), NOW)).toBe('1 min left to reply');
  expect(replyTimeText(inMin(0), NOW)).toBe('Reply time over');
  expect(replyTimeText(null, NOW)).toBe('Reply time over');
});

it('stands out in the last 4 hours only', () => {
  expect(isReplyUrgent(inMin(239), NOW)).toBe(true);
  expect(isReplyUrgent(inMin(240), NOW)).toBe(false);
  expect(isReplyUrgent(null, NOW)).toBe(false);
});

it('links to the chat in the sales inbox', () => {
  expect(instagramChatHref('9000001')).toBe('/team/sales-inbox?tab=instagram&chat=9000001');
});
