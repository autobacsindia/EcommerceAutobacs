/** The premium chats list + chat screen logic: pins, filter counts, unread divider, bubble runs, layout. */
import { cleanPrefs, forgetPrefs, loadPrefs, MAX_PINNED, pinnedFor, resetPrefs, togglePin } from '../src/lib/chatPrefs';
import { dmPartnerId, filterCounts, sortChannels } from '../src/lib/channels';
import { buildRows, rowIndexOf } from '../src/lib/rows';
import { layoutFor } from '../src/ui/layout';
import { chan, msg, person } from './fixtures';

describe('pinned chats', () => {
  let disk: string | null = null;
  const backend = { read: async () => disk, write: async (j: string) => { disk = j; } };
  beforeEach(() => {
    disk = null;
    resetPrefs(backend);
  });

  test('pin puts newest pin first, unpin removes, both saved to disk', async () => {
    await loadPrefs();
    expect(togglePin('u1', 'a')).toBe('pinned');
    expect(togglePin('u1', 'b')).toBe('pinned');
    expect(pinnedFor('u1')).toEqual(['b', 'a']);
    expect(togglePin('u1', 'a')).toBe('unpinned');
    expect(pinnedFor('u1')).toEqual(['b']);
    expect(JSON.parse(disk!)).toEqual({ pinned: { u1: ['b'] } });
  });

  test('refuses past the limit instead of silently dropping an old pin', async () => {
    await loadPrefs();
    for (let i = 0; i < MAX_PINNED; i += 1) togglePin('u1', `c${i}`);
    expect(togglePin('u1', 'one-more')).toBe('full');
    expect(pinnedFor('u1')).toHaveLength(MAX_PINNED);
  });

  test('pins are per account; forgetting one account keeps the other', async () => {
    await loadPrefs();
    togglePin('u1', 'a');
    togglePin('u2', 'z');
    forgetPrefs('u1');
    expect(pinnedFor('u1')).toEqual([]);
    expect(pinnedFor('u2')).toEqual(['z']);
  });

  test('a corrupt or hand-edited file is cleaned, never trusted', async () => {
    expect(cleanPrefs({ pinned: { u1: ['a', 'a', 7, '', 'b'], u2: 'x' } })).toEqual({ pinned: { u1: ['a', 'b'] }, callsSeen: {} });
    expect(cleanPrefs(null)).toEqual({ pinned: {}, callsSeen: {} });
    disk = '{not json';
    resetPrefs(backend);
    await loadPrefs();
    expect(pinnedFor('u1')).toEqual([]);
  });

  test('a failing disk never blocks pinning', async () => {
    resetPrefs({ read: async () => { throw new Error('disk'); }, write: async () => { throw new Error('full'); } });
    await loadPrefs();
    expect(togglePin('u1', 'a')).toBe('pinned');
    expect(pinnedFor('u1')).toEqual(['a']);
  });
});

test('pinned chats sort first in pin order, the rest by newest activity', () => {
  const list = [
    chan({ id: 'old', lastMessageAt: '2026-11-01T00:00:00Z' }),
    chan({ id: 'new', lastMessageAt: '2026-12-01T00:00:00Z' }),
    chan({ id: 'p2', lastMessageAt: '2026-10-01T00:00:00Z' }),
    chan({ id: 'p1', lastMessageAt: null }),
  ];
  expect(sortChannels(list, ['p1', 'p2']).map((c) => c.id)).toEqual(['p1', 'p2', 'new', 'old']);
  // A pin for a chat that no longer exists is harmless.
  expect(sortChannels(list, ['gone']).map((c) => c.id)).toEqual(['new', 'old', 'p2', 'p1']);
});

test('filter chip counts: unread respects mute / @-only, Spaces include spaces and group DMs, Between teams the team pairs', () => {
  const list = [
    chan({ id: 'a', unread: 3 }),
    chan({ id: 'b', unread: 3, notify: 'off' }),
    chan({ id: 'c', unread: 3, notify: 'mentions', unreadMentions: 0 }),
    chan({ id: 'd', kind: 'space' }),
    chan({ id: 'e', group: true }),
    chan({ id: 'f', kind: 'space', audience: 'teams', key: 'pair:accounts:sales' }),
  ];
  expect(filterCounts(list)).toEqual({ unread: 1, spaces: 2, teams: 1, updates: 0 });
});

test('the online dot is only for 1-to-1 chats', () => {
  expect(dmPartnerId(chan({ partner: person('u9', 'Sana') }))).toBe('u9');
  expect(dmPartnerId(chan({ group: true, partner: person('u9', 'Sana') }))).toBeNull();
  expect(dmPartnerId(chan({ kind: 'space' }))).toBeNull();
});

describe('chat rows', () => {
  const me = person('me', 'Me');
  const them = person('u2', 'Priya Nair');

  test('"N unread messages" sits above the oldest unread, ignoring my own and system posts', () => {
    const list = [
      msg({ seq: 1, sender: them }),
      msg({ seq: 2, sender: them }),
      msg({ seq: 3, sender: me }),
      msg({ seq: 4, sender: them }),
      msg({ seq: 5, kind: 'system', sender: null }),
    ];
    const rows = buildRows(list, false, { unreadAfterSeq: 1, meId: 'me' });
    const at = rows.findIndex((r) => r.kind === 'unread');
    expect(rows[at]).toEqual({ kind: 'unread', key: 'unread', count: 2 });
    // Inverted list: the row just before the divider is the oldest unread (seq 2).
    expect(rows[at - 1]).toMatchObject({ kind: 'msg', m: { seq: 2 }, first: true });
  });

  test('no divider when nothing was unread, or only my own messages are newer', () => {
    const list = [msg({ seq: 1, sender: them }), msg({ seq: 2, sender: me })];
    expect(buildRows(list, false, { unreadAfterSeq: null, meId: 'me' }).some((r) => r.kind === 'unread')).toBe(false);
    expect(buildRows(list, false, { unreadAfterSeq: 1, meId: 'me' }).some((r) => r.kind === 'unread')).toBe(false);
  });

  test('only the first bubble of a run gets the tail', () => {
    const list = [msg({ seq: 1, sender: them }), msg({ seq: 2, sender: them }), msg({ seq: 3, sender: me })];
    const firsts = buildRows(list, true)
      .filter((r) => r.kind === 'msg')
      .map((r) => (r.kind === 'msg' ? [r.m.seq, r.first] : null));
    expect(firsts).toEqual([[3, true], [2, false], [1, true]]);
  });

  test('rowIndexOf finds a loaded message and says -1 for one not loaded', () => {
    const a = msg({ seq: 1 });
    const rows = buildRows([a], false);
    expect(rowIndexOf(rows, a.id)).toBe(0);
    expect(rowIndexOf(rows, 'nope')).toBe(-1);
  });
});

test('layout: phones full width, tablets a centred column with capped bubbles', () => {
  expect(layoutFor(390)).toMatchObject({ tablet: false, columnWidth: 390, bubbleMax: 320 });
  expect(layoutFor(1024)).toMatchObject({ tablet: true, columnWidth: 760, bubbleMax: 520 });
  // Largest text: bubbles get more of the width so words do not wrap one per line.
  expect(layoutFor(360, 1.4).bubbleMax).toBe(317);
});
