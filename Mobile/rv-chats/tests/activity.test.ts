/** In-app notification counts (tab badges), the Calls "seen" mark, and the Firebase build hook. */
import { isUnreadMention, newMissedCalls, unreadMentionTotal } from '../src/lib/activity';
import { callsSeenAt, cleanPrefs, forgetPrefs, loadPrefs, markCallsSeen, resetPrefs, togglePin } from '../src/lib/chatPrefs';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { withFirebase } = require('../app.config.js') as {
  withFirebase: (c: Record<string, unknown>, env: Record<string, string | undefined>, exists: (p: string) => boolean) => Record<string, unknown>;
};

const call = (at: string, direction: 'incoming' | 'outgoing', outcome: 'missed' | 'cancelled' | 'completed' | 'declined') => ({ at, direction, outcome });

describe('Mentions tab badge', () => {
  test('sums unread @mentions over every chat, muted ones included', () => {
    expect(unreadMentionTotal([{ unreadMentions: 2 }, { unreadMentions: 0 }, { unreadMentions: 1 }])).toBe(3);
  });
  test('an empty list or a bad count never shows a badge', () => {
    expect(unreadMentionTotal([])).toBe(0);
    expect(unreadMentionTotal([{ unreadMentions: -4 }])).toBe(0);
  });
  test('a mention row is unread only while its chat has not been read past it', () => {
    const chats = [{ id: 'c1', lastReadSeq: 5 }];
    expect(isUnreadMention({ seq: 6, channelId: 'c1' }, chats)).toBe(true);
    expect(isUnreadMention({ seq: 5, channelId: 'c1' }, chats)).toBe(false);
    // Search/mentions results carry the chat in `channel`.
    expect(isUnreadMention({ seq: 9, channelId: 'x', channel: 'c1' }, chats)).toBe(true);
    // A chat I can no longer see: never highlighted.
    expect(isUnreadMention({ seq: 9, channelId: 'gone' }, chats)).toBe(false);
  });
});

describe('Calls tab badge', () => {
  const calls = [
    call('2026-12-04T10:00:00Z', 'incoming', 'missed'),
    call('2026-12-04T09:00:00Z', 'incoming', 'cancelled'),
    call('2026-12-04T08:00:00Z', 'incoming', 'completed'),
    call('2026-12-04T07:00:00Z', 'outgoing', 'missed'), // I called, no answer: not mine to miss
    call('2026-12-04T06:00:00Z', 'incoming', 'declined'), // I chose to decline
  ];
  test('counts only calls to me I did not pick up', () => {
    expect(newMissedCalls(calls, null)).toBe(2);
  });
  test('only those after I last opened the Calls tab', () => {
    expect(newMissedCalls(calls, '2026-12-04T09:30:00Z')).toBe(1);
    expect(newMissedCalls(calls, '2026-12-04T10:00:00Z')).toBe(0);
  });
});

describe('Calls "seen" mark (per account, on this phone)', () => {
  let disk: string | null = null;
  const backend = { read: async () => disk, write: async (j: string) => { disk = j; } };
  beforeEach(() => {
    disk = null;
    resetPrefs(backend);
  });

  test('is saved per account and never moves backwards', async () => {
    await loadPrefs();
    markCallsSeen('u1', '2026-12-04T10:00:00Z');
    markCallsSeen('u1', '2026-12-04T09:00:00Z');
    expect(callsSeenAt('u1')).toBe('2026-12-04T10:00:00Z');
    expect(callsSeenAt('u2')).toBeNull();
    expect(JSON.parse(disk!).callsSeen).toEqual({ u1: '2026-12-04T10:00:00Z' });
  });
  test('ignores a bad date', async () => {
    await loadPrefs();
    markCallsSeen('u1', 'not a date');
    expect(callsSeenAt('u1')).toBeNull();
  });
  test('signing out forgets it along with the pins', async () => {
    await loadPrefs();
    togglePin('u1', 'c1');
    markCallsSeen('u1', '2026-12-04T10:00:00Z');
    forgetPrefs('u1');
    expect(callsSeenAt('u1')).toBeNull();
  });
  test('a hand-edited file keeps only real dates', () => {
    expect(cleanPrefs({ callsSeen: { u1: '2026-12-04T10:00:00Z', u2: 'junk', u3: 7 } }).callsSeen).toEqual({ u1: '2026-12-04T10:00:00Z' });
  });
});

describe('Firebase file for Android push (app.config.js)', () => {
  const base = { android: { package: 'in.autobacs.rvchats' } };
  test('no file anywhere: the build goes ahead without push', () => {
    expect(withFirebase(base, {}, () => false)).toEqual(base);
  });
  test('GOOGLE_SERVICES_JSON (an EAS file variable) wins', () => {
    const out = withFirebase(base, { GOOGLE_SERVICES_JSON: '/eas/secret/gs.json' }, () => true);
    expect(out.android).toEqual({ package: 'in.autobacs.rvchats', googleServicesFile: '/eas/secret/gs.json' });
  });
  test('falls back to a local, git-ignored ./google-services.json', () => {
    const out = withFirebase(base, { GOOGLE_SERVICES_JSON: '/missing.json' }, (p) => p.endsWith('google-services.json') && !p.startsWith('/missing'));
    expect((out.android as { googleServicesFile?: string }).googleServicesFile).toBe('./google-services.json');
  });
});
