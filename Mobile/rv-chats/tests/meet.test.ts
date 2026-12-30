/** Google Meet calls in groups (src/lib/meet.ts): the website's rules and words. */
import { callMessage, isMeetLink, mustSaveLink, usesMeet } from '../src/lib/meet';

const LINK = 'https://meet.google.com/abc-defg-hij';

test('only a real Google Meet meeting link is taken', () => {
  expect([LINK, ` ${LINK} `, `${LINK}?authuser=1`].every(isMeetLink)).toBe(true);
  expect(['', 'https://meet.google.com/new', 'http://meet.google.com/abc-defg-hij', 'https://meet.google.com.evil.in/abc-defg-hij', `${LINK} x`].some(isMeetLink)).toBe(false);
});

test('the call message is the one the website posts', () => {
  expect(callMessage(LINK)).toBe(`📞 Started a call — join here: ${LINK}`);
});

test('groups and spaces use Meet; one-to-one chats do not', () => {
  expect([usesMeet({ kind: 'space' }), usesMeet({ kind: 'dm', group: true }), usesMeet({ kind: 'dm' })]).toEqual([true, true, false]);
});

test('the link is saved only when asked, allowed and different', () => {
  expect(mustSaveLink({ canSetMeet: true, meetUrl: null }, LINK, true)).toBe(true);
  expect(mustSaveLink({ canSetMeet: true, meetUrl: null }, LINK, false)).toBe(false);
  expect(mustSaveLink({ canSetMeet: false, meetUrl: null }, LINK, true)).toBe(false);
  expect(mustSaveLink({ canSetMeet: true, meetUrl: LINK }, LINK, true)).toBe(false);
});
