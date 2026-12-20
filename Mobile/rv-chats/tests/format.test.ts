import { badgeCount, initials, isEditable, listTime, pauseChoices, pausedLine, previewLine, reminderChoices, threadNote, unreadLabel } from '../src/lib/format';
import { filterChannels, channelSubtitle, sortChannels } from '../src/lib/channels';
import { buildRows } from '../src/lib/rows';
import { chan, msg, person } from './fixtures';

const now = new Date(2026, 11, 1, 15, 0); // 1 Dec 2026, 3 pm local

test('list times: today, yesterday, this week, older', () => {
  expect(listTime(new Date(2026, 11, 1, 9, 5).toISOString(), now)).toBe('9:05 am');
  expect(listTime(new Date(2026, 10, 30, 22, 0).toISOString(), now)).toBe('Yesterday');
  expect(listTime(new Date(2026, 10, 27, 10, 0).toISOString(), now)).toBe('Fri');
  expect(listTime(new Date(2026, 9, 3, 10, 0).toISOString(), now)).toBe('3 Oct');
  expect(listTime(null, now)).toBe('');
});

test('preview line says who wrote it, except in a 1-to-1', () => {
  expect(previewLine(chan({ lastPreview: { by: 'Priya Nair', mine: false, text: 'hi', deleted: false } }))).toBe('hi');
  expect(previewLine(chan({ kind: 'space', lastPreview: { by: 'Priya Nair', mine: false, text: 'hi', deleted: false } }))).toBe('Priya: hi');
  expect(previewLine(chan({ lastPreview: { by: 'Me', mine: true, text: 'ok', deleted: false } }))).toBe('You: ok');
  expect(previewLine(chan({ lastPreview: { by: 'x', mine: false, text: '', deleted: true } }))).toBe('Message deleted');
  expect(previewLine(chan({ lastPreview: null }))).toBe('No messages yet');
});

test('initials, badges, unread labels, edit window', () => {
  expect(initials('Priya Nair')).toBe('PN');
  expect(initials('#sales')).toBe('S');
  expect(unreadLabel(150)).toBe('99+');
  expect(badgeCount(chan({ unread: 4, notify: 'off' }))).toBe(0);
  expect(isEditable({ editableUntil: new Date(Date.now() + 60_000).toISOString() })).toBe(true);
  expect(isEditable({ editableUntil: null })).toBe(false);
});

test('chat filters and subtitles', () => {
  const list = [chan({ id: 'a', unread: 2 }), chan({ id: 'b', kind: 'space', name: 'Sales team' }), chan({ id: 'c', group: true, name: 'Anu and Ravi' })];
  expect(filterChannels(list, 'unread', '').map((c) => c.id)).toEqual(['a']);
  expect(filterChannels(list, 'spaces', '').map((c) => c.id)).toEqual(['b', 'c']);
  expect(filterChannels(list, 'teams', '').map((c) => c.id)).toEqual([]);
  expect(filterChannels(list, 'all', 'sales').map((c) => c.id)).toEqual(['b']);
  expect(channelSubtitle(chan({ partner: person('u2', 'P', { teamLabel: 'Sales' }) }))).toBe('Sales');
  expect(channelSubtitle(chan({ group: true, memberIds: ['1', '2', '3'] }))).toBe('3 people');
});

test('rows: newest first, a day divider above each day, names only when the sender changes', () => {
  const a = msg({ seq: 1, createdAt: new Date(2026, 10, 30, 10).toISOString() });
  const b = msg({ seq: 2, createdAt: new Date(2026, 11, 1, 10).toISOString() });
  const c = msg({ seq: 3, createdAt: new Date(2026, 11, 1, 11).toISOString() });
  const rows = buildRows([a, b, c], true);
  expect(rows.map((r) => (r.kind === 'msg' ? r.m.seq : r.kind))).toEqual([3, 2, 'day', 1, 'day']);
  expect(rows[0]).toMatchObject({ showName: false }); // same sender as the one above it
  expect(rows[1]).toMatchObject({ showName: true });
  expect(buildRows([a], false)[0]).toMatchObject({ showName: false });
});

test('chats sort newest first, empty ones last by name', () => {
  const list = [
    chan({ id: 'e2', name: 'Zed', lastMessageAt: null }),
    chan({ id: 'old', lastMessageAt: '2026-11-01T00:00:00Z' }),
    chan({ id: 'e1', name: 'Alpha', lastMessageAt: null }),
    chan({ id: 'new', lastMessageAt: '2026-12-01T00:00:00Z' }),
  ];
  expect(sortChannels(list).map((c) => c.id)).toEqual(['new', 'old', 'e1', 'e2']);
});

describe('threadNote (My threads)', () => {
  test('reply count, and the new ones', () => {
    expect(threadNote(1, 0)).toBe('1 reply');
    expect(threadNote(3, 2)).toBe('3 replies · 2 new');
  });
});

describe('reminderChoices', () => {
  test('in 1 hour, in 3 hours, tomorrow 9 AM', () => {
    const now = new Date(2026, 11, 19, 22, 30);
    const c = reminderChoices(now);
    expect(c.map((x) => x.label)).toEqual(['In 1 hour', 'In 3 hours', 'Tomorrow 9 AM']);
    expect(c[0].at.getTime() - now.getTime()).toBe(3_600_000);
    expect(c[2].at).toEqual(new Date(2026, 11, 20, 9, 0));
  });
});

describe('new space name', () => {
  test('2–60 characters with a letter or number', () => {
    const { spaceNameProblem } = jest.requireActual('../src/lib/channels') as typeof import('../src/lib/channels');
    expect(spaceNameProblem(' a ')).toMatch(/at least 2/);
    expect(spaceNameProblem('x'.repeat(61))).toMatch(/under 60/);
    expect(spaceNameProblem('--')).toMatch(/letters or numbers/);
    expect(spaceNameProblem('delhi-installs')).toBeNull();
  });
});

describe('pause notifications', () => {
  test('1 hour, 8 hours, until 8 AM tomorrow', () => {
    const now = new Date(2026, 11, 19, 22, 0);
    const c = pauseChoices(now);
    expect(c.map((x) => x.label)).toEqual(['For 1 hour', 'For 8 hours', 'Until 8 AM tomorrow']);
    expect(c[1].until.getTime() - now.getTime()).toBe(8 * 3_600_000);
    expect(c[2].until).toEqual(new Date(2026, 11, 20, 8, 0));
  });
  test('the line says today or tomorrow', () => {
    const now = new Date(2026, 11, 19, 10, 0);
    expect(pausedLine(new Date(2026, 11, 19, 18, 30).toISOString(), now)).toMatch(/^Paused until \d/);
    expect(pausedLine(new Date(2026, 11, 20, 8, 0).toISOString(), now)).toMatch(/^Paused until tomorrow, /);
  });
});
