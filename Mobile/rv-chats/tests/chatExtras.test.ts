import { bigEmoji } from '../src/lib/bigEmoji';
import { fileUrl, isOurFile } from '../src/lib/files';
import { holdMove } from '../src/lib/holdToTalk';
import { hostOf, isDocument, isMedia, linksIn, photosOf } from '../src/lib/media';
import { mentionsAhead } from '../src/lib/mentions';
import { messageParams } from '../src/lib/openView';
import { parseMessage, phoneDigits, plainText } from '../src/lib/richText';
import { canDeleteAll, canForward, canPick, copyLines, forwardIds, MAX_PICKED, privateReplyText } from '../src/lib/select';
import { msg, person } from './fixtures';

const me = person('me', 'Devi');
const photo = (url: string) => ({ url, kind: 'image', name: `${url}.jpg`, mime: 'image/jpeg', size: 1 });

describe('big emoji', () => {
  test.each([['👍', 1], ['❤️', 1], ['👍🏽', 1], ['👨‍👩‍👧', 1], ['🇮🇳', 1], ['1️⃣', 1], ['😂😂', 2], [' 🎉 🎉 🎉 ', 3]])('%s is %d', (t, n) => expect(bigEmoji(t)).toBe(n));
  test.each(['', '👍👍👍👍', '👍 ok', 'ok', '1', '#', '12345', '*'])('"%s" is ordinary text', (t) => expect(bigEmoji(t)).toBe(0));
});

describe('tappable phone numbers and emails', () => {
  const links = (t: string) => parseMessage(t).flatMap((b) => (b.t === 'para' ? b.children : [])).flatMap((n) => (n.t === 'link' ? [n.url] : []));
  test.each([
    ['Call 9876543210 now', 'tel:+919876543210'],
    ['+91 98765 43210', 'tel:+919876543210'],
    ['09876543210.', 'tel:+919876543210'],
    ['mail anu@autobacsindia.com', 'mailto:anu@autobacsindia.com'],
  ])('%s', (t, url) => expect(links(t)).toEqual([url]));
  // Order numbers, prices and tracking codes must stay plain.
  test.each(['order 12345678901234', 'AB-9876543210', '₹1,23,456', '#9876543210', '5876543210', '9876543210123'])('%s is left alone', (t) => expect(links(t)).toEqual([]));
  test('an @mention still wins, and previews keep the words', () => {
    expect(parseMessage('@Anu Das 9876543210', ['Anu Das'])[0]).toMatchObject({ children: [{ t: 'mention' }, { t: 'text' }, { t: 'link' }] });
    expect(plainText('call 9876543210')).toBe('call 9876543210');
    expect(phoneDigits('098765 43210')).toBe('919876543210');
  });
});

describe('choosing several messages', () => {
  const now = Date.parse('2026-12-01T07:00:00Z');
  const mine = msg({ sender: me, editableUntil: '2026-12-01T07:10:00Z' });
  const late = msg({ sender: me, editableUntil: '2026-12-01T06:50:00Z' });
  test('one copies as its words, several say who and when, files are skipped', () => {
    expect(copyLines([msg({ text: '*hi*' })])).toBe('*hi*');
    const lines = copyLines([msg({ text: '*one*' }), msg({ text: '' }), msg({ text: 'two', sender: me })]).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\[.+\] Priya Nair: one$/);
    expect(lines[1]).toMatch(/Devi: two$/);
  });
  test('delete only when all are mine and in time', () => {
    expect(canDeleteAll([mine], 'me', now)).toBe(true);
    expect(canDeleteAll([mine, late], 'me', now)).toBe(false);
    expect(canDeleteAll([mine, msg()], 'me', now)).toBe(false);
    expect(canDeleteAll([], 'me', now)).toBe(false);
  });
  test('deleted, unsent and automatic posts cannot be chosen', () => {
    expect([msg(), msg({ deleted: true }), msg({ pending: 'failed' }), msg({ kind: 'system' })].map(canPick)).toEqual([true, false, false, false]);
    expect(canForward(msg({ text: '', attachments: [] }))).toBe(false);
  });
  test('the forward list: no repeats, capped', () => {
    expect(forwardIds('a,b,a,')).toEqual(['a', 'b']);
    expect(forwardIds(undefined)).toEqual([]);
    expect(forwardIds(Array.from({ length: 30 }, (_, i) => `m${i}`).join(','))).toHaveLength(MAX_PICKED);
  });
  test('reply privately quotes once and keeps what was typed', () => {
    const m = msg({ text: 'where is\nthe order?' });
    const once = privateReplyText(m, 'hello');
    expect(once).toBe('> Priya Nair: where is the order?\nhello');
    expect(privateReplyText(m, once)).toBe(once);
  });
});

describe('media, documents and links', () => {
  test('photos of the chat, oldest first, without deleted or unsent ones', () => {
    const list = [msg({ attachments: [photo('/a'), photo('/b')] }), msg({ deleted: true, attachments: [photo('/x')] }), msg({ pending: 'sending', attachments: [photo('/y')] }), msg({ attachments: [photo('/c')] })];
    expect(photosOf(list).map((p) => p.url)).toEqual(['/a', '/b', '/c']);
  });
  test('kinds', () => {
    expect(['image/png', 'video/mp4', 'audio/mp4', 'application/pdf'].map((mime) => [isMedia({ mime }), isDocument({ mime })])).toEqual([[true, false], [true, false], [false, false], [false, true]]);
  });
  test('links once each, without the punctuation after them', () => {
    expect(linksIn('see https://a.in/x, and (https://b.in) https://a.in/x.')).toEqual(['https://a.in/x', 'https://b.in']);
    expect(hostOf('https://www.autobacsindia.com/shop?x=1')).toBe('autobacsindia.com');
  });
  test('the sign-in header goes to our server only', () => {
    const api = 'https://api.x.in/api/v1';
    expect(isOurFile(api, fileUrl(api, '/api/v1/chat/channels/1/files/a'))).toBe(true);
    expect(isOurFile(api, 'https://res.cloudinary.com/a.jpg')).toBe(false);
    expect(isOurFile(api, 'https://api.x.in.evil.com/a.jpg')).toBe(false);
    expect(fileUrl(api, 'file:///tmp/a.jpg')).toBe('file:///tmp/a.jpg');
  });
});

test('the @ button walks through unread mentions of me, oldest first', () => {
  const list = [msg({ seq: 1, mentions: ['me'] }), msg({ seq: 5, mentions: ['me'] }), msg({ seq: 6 }), msg({ seq: 7, mentionAll: true }), msg({ seq: 8, mentions: ['me'], deleted: true }), msg({ seq: 9, mentionAll: true, sender: me })];
  expect(mentionsAhead(list, 'me', 3, new Set()).map((m) => m.seq)).toEqual([5, 7]);
  expect(mentionsAhead(list, 'me', 3, new Set([list[1].id])).map((m) => m.seq)).toEqual([7]);
  expect(mentionsAhead(list, 'me', null, new Set())).toEqual([]);
});

test('a found message opens on itself, in its thread, or among the order updates', () => {
  expect(messageParams(msg({ id: 'a', seq: 4 }), 'c')).toEqual({ id: 'c', msg: 'a', at: '4' });
  expect(messageParams(msg({ id: 'a', threadRoot: 'r' }), 'c')).toEqual({ id: 'c', thread: 'r' });
  expect(messageParams(msg({ id: 'a', seq: 4, kind: 'system' }), 'c')).toMatchObject({ view: 'updates' });
});

test('hold to talk: left throws away, up locks, small moves keep recording', () => {
  expect(holdMove(-120, -10)).toBe('cancel');
  expect(holdMove(-20, -90)).toBe('lock');
  expect(holdMove(-60, -40)).toBe('hold');
  expect(holdMove(40, 60)).toBe('hold');
});
