import { bigEmoji } from '../src/lib/bigEmoji';
import { fileUrl, isOurFile } from '../src/lib/files';
import { holdMove } from '../src/lib/holdToTalk';
import { hostOf, isDocument, isMedia, linksIn, photosOf } from '../src/lib/media';
import { mentionsAhead } from '../src/lib/mentions';
import { jumpParams, messageParams } from '../src/lib/openView';
import { parseMessage, phoneDigits, plainText } from '../src/lib/richText';
import { canDeleteAll, canForward, canPick, copyLines, forwardIds, MAX_PICKED, privateReplyText } from '../src/lib/select';
import { lastSeenLabel, lastSeenShort } from '../src/lib/format';
import { MUTE_CHOICES, mutedLine, muteUntil } from '../src/lib/mute';
import { channelPhoto } from '../src/lib/channels';
import { chan, msg, person } from './fixtures';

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
    expect(copyLines([msg({ text: '*hi*' })])).toBe('hi'); // plain text, as the website (owner, Dec 2026)
    const lines = copyLines([msg({ text: '*one*' }), msg({ text: '' }), msg({ text: 'two', sender: me })]).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\[.+\] Priya Nair: one$/);
    expect(lines[1]).toMatch(/Devi: two$/);
  });
  test('delete only when all are mine and in time', () => {
    expect(canDeleteAll([mine], 'me', false, now)).toBe(true);
    expect(canDeleteAll([mine, late], 'me', false, now)).toBe(false);
    expect(canDeleteAll([mine, msg()], 'me', false, now)).toBe(false);
    expect(canDeleteAll([], 'me', false, now)).toBe(false);
  });
  test('whoever runs the group may delete anyone’s, however old — but nothing deleted, unsent or automatic', () => {
    expect(canDeleteAll([mine, late, msg()], 'me', true, now)).toBe(true);
    for (const m of [msg({ deleted: true }), msg({ pending: 'failed' }), msg({ kind: 'system' })]) expect(canDeleteAll([msg(), m], 'me', true, now)).toBe(false);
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
  expect(mentionsAhead(list, 'me', null, 3, new Set()).map((m) => m.seq)).toEqual([5, 7]);
  expect(mentionsAhead(list, 'me', null, 3, new Set([list[1].id])).map((m) => m.seq)).toEqual([7]);
  expect(mentionsAhead(list, 'me', null, null, new Set())).toEqual([]);
});

test('the @ button also stops at mentions of my whole team, not another team', () => {
  const list = [msg({ seq: 5, mentionTeams: ['sales'] }), msg({ seq: 6, mentionTeams: ['accounts'] }), msg({ seq: 7, mentions: ['me'] })];
  expect(mentionsAhead(list, 'me', 'sales', 3, new Set()).map((m) => m.seq)).toEqual([5, 7]);
  expect(mentionsAhead(list, 'me', null, 3, new Set()).map((m) => m.seq)).toEqual([7]);
  // An older server sends no mentionTeams at all.
  expect(mentionsAhead([msg({ seq: 5, mentionTeams: undefined as never })], 'me', 'sales', 3, new Set())).toEqual([]);
});

test('the same search result opened twice gives the chat something new to react to', () => {
  const m = msg({ id: 'a', seq: 4 });
  const [one, two] = [jumpParams(m, 'c'), jumpParams(m, 'c')];
  expect(one).toMatchObject({ id: 'c', msg: 'a', at: '4' });
  expect(two.jump).not.toBe(one.jump);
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

test('last seen, in words', () => {
  const now = new Date(2026, 11, 21, 15, 0);
  expect(lastSeenLabel(new Date(2026, 11, 21, 9, 41).toISOString(), now)).toMatch(/^last seen today at 9:41 am$/i);
  expect(lastSeenLabel(new Date(2026, 11, 20, 9, 41).toISOString(), now)).toMatch(/^last seen yesterday at /);
  expect(lastSeenLabel(new Date(2026, 11, 10, 9, 41).toISOString(), now)).toMatch(/^last seen Thu, 10 Dec at /);
  expect(lastSeenShort(new Date(2026, 11, 21, 9, 41).toISOString(), now)).toMatch(/^last seen 9:41 am$/i);
  expect(lastSeenShort(new Date(2026, 11, 20, 9, 41).toISOString(), now)).toBe('last seen yesterday');
  expect(lastSeenShort(null)).toBe('');
  expect([lastSeenLabel(undefined), lastSeenLabel('junk')]).toEqual(['', '']);
});

test('mute: 8 hours, 1 week, always; the end is shown only for a timed one', () => {
  expect(MUTE_CHOICES.map((m) => m.hours)).toEqual([8, 168, null]);
  expect(muteUntil(8, Date.parse('2026-12-01T00:00:00Z'))).toBe('2026-12-01T08:00:00.000Z');
  const now = new Date(2026, 11, 21, 9, 0);
  const mutedUntil = new Date(2026, 11, 21, 17, 0).toISOString();
  expect(mutedLine({ notify: 'off', mutedUntil }, now)).toMatch(/^Muted until today, 5:00 pm\.$/i);
  expect(mutedLine({ notify: 'off', mutedUntil: null }, now)).toBe('');
  expect(mutedLine({ notify: 'all', mutedUntil }, now)).toBe('');
});

test('a chat’s picture: the person’s, else the group’s own, else none', () => {
  expect(channelPhoto(chan({ partner: person('a', 'A', { avatarUrl: 'https://x/a.jpg' }) }))).toBe('https://x/a.jpg');
  expect(channelPhoto(chan({ kind: 'space', photoUrl: '/api/v1/chat/channels/c1/files/g.png' }))).toBe('/api/v1/chat/channels/c1/files/g.png');
  expect(channelPhoto(chan({ partner: person('a', 'A') }))).toBeNull();
});

describe('Copy and tapping a sender (Dec 2026)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { copyableText } = require('../src/lib/richText') as typeof import('../src/lib/richText');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { personTap } = require('../src/lib/select') as typeof import('../src/lib/select');

  it('Copy gives plain words, line breaks and list marks kept', () => {
    expect(copyableText('Supplier quote')).toBe('Supplier quote');
    expect(copyableText('*Total* is _₹4,500_\n- pads\n- oil {c:red}today{/c}')).toBe('Total is ₹4,500\n- pads\n- oil today');
    expect(copyableText('See [the sheet](https://x.example/s)')).toBe('See the sheet (https://x.example/s)');
    expect(copyableText('```\nnpm ci\n```')).toBe('npm ci');
  });

  it('a photo with no caption has nothing to copy', () => {
    expect(copyableText('')).toBe('');
    expect(copyableText('  \n ')).toBe('');
  });

  it('tapping a sender opens their chat, not mine, and not someone who left', () => {
    const people = [{ id: 'me' }, { id: 'anu' }];
    expect(personTap('anu', 'me', people)).toBe('chat');
    expect(personTap('me', 'me', people)).toBe('me');
    expect(personTap('ravi', 'me', people)).toBe('left');
  });
});
