/** The sales inbox on the phone: RV web's paths, badges, labels, and where each row opens. */
import { askedText, badgeText, inboxListPath, inboxTarget, kindIcon, kindLabel, ownerLine, reviewAskedPath, reviewChatPhone, reviewListPath, rowTime, STATUS_CHIP, type InboxRow } from '../src/lib/salesInbox';

test('list paths are RV web’s', () => {
  expect(inboxListPath({ tab: 'all', view: 'all' })).toBe('/staff/sales-inbox?tab=all');
  expect(inboxListPath({ tab: 'meta', view: 'mine', q: ' 98 ', cursor: 'x/y' })).toBe('/staff/sales-inbox?tab=meta&view=mine&q=98&cursor=x%2Fy');
  expect(reviewListPath()).toBe('/staff/sales-inbox/reviews');
  expect(reviewListPath('a b')).toBe('/staff/sales-inbox/reviews?cursor=a%20b');
  expect(reviewAskedPath('o/1')).toBe('/staff/sales-inbox/reviews/o%2F1/asked');
});

test('badges: nothing for 0, capped at the server cap', () => {
  expect(badgeText(0, 100)).toBe('');
  expect(badgeText(undefined, 100)).toBe('');
  expect(badgeText(7, 100)).toBe('7');
  expect(badgeText(100, 100)).toBe('99+');
});

test('each row opens the record RV web opens', () => {
  expect(inboxTarget({ kind: 'whatsapp', id: '+919800000401' })).toEqual({ pathname: '/whatsapp-chat/[phone]', params: { phone: '+919800000401' } });
  expect(inboxTarget({ kind: 'meta', id: 'm1' })).toEqual({ pathname: '/meta-leads/[id]', params: { id: 'm1' } });
  expect(inboxTarget({ kind: 'website', id: 'w1' })).toEqual({ pathname: '/leads/[id]', params: { id: 'w1' } });
  expect(inboxTarget({ kind: 'partner', id: 'p1' })).toEqual({ pathname: '/leads/[id]', params: { id: 'p1' } });
  expect(inboxTarget({ kind: 'call', id: 'c1' })).toBe('/calls');
  // Not the lead screen: an Instagram chat id is not a lead id.
  expect(inboxTarget({ kind: 'instagram', id: 'ig1' })).toEqual({ pathname: '/instagram-chat/[id]', params: { id: 'ig1' } });
});

test('a lead source this app does not know yet still shows, and opens nothing wrong', () => {
  const kind = 'telegram' as unknown as InboxRow['kind'];
  expect(inboxTarget({ kind, id: 't1' })).toBeNull();
  expect(kindLabel(kind)).toBe('New source');
  expect(kindIcon(kind)).toBeTruthy();
  expect(ownerLine({ owner: null, also: [kind, 'instagram'] })).toBe('also New source, Instagram');
});

test('labels', () => {
  expect(ownerLine({ owner: { name: 'Divya', mine: false }, also: ['website', 'meta'] })).toBe('Divya · also Website, Meta ads');
  expect(ownerLine({ owner: { name: 'Me', mine: true } })).toBe('Yours');
  expect(ownerLine({ owner: null })).toBe('');
  expect(STATUS_CHIP.chat).toBeNull();
  expect(STATUS_CHIP.call_back).toEqual({ text: 'Call back', tone: 'bad' });
  expect(askedText({ byName: '', at: 'x', via: 'call', count: 1 }, () => 'today')).toBe('Called by someone, today');
  expect(reviewChatPhone('9800000404')).toBe('+919800000404');
});

test('row time: today’s clock, Yesterday, else a short date (India time)', () => {
  const now = new Date('2026-12-19T12:00:00Z');
  expect(rowTime('2026-12-19T12:30:00Z', now)).toBe('6:00 PM');
  expect(rowTime('2026-12-18T12:00:00Z', now)).toBe('Yesterday');
  expect(rowTime('2026-12-10T12:00:00Z', now)).toBe('10/12/26');
  expect(rowTime(null, now)).toBe('');
});
