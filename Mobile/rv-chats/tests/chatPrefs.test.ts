import { archivedFor, cleanPrefs, isArchived, resetPrefs, setArchived } from '../src/lib/chatPrefs';

describe('archived chats (this phone only)', () => {
  beforeEach(() => resetPrefs({ read: async () => null, write: async () => {} }));

  test('an archived chat stays hidden until a newer message arrives', () => {
    setArchived('u1', { id: 'c1', lastMessageSeq: 10 }, true);
    const a = archivedFor('u1');
    expect(isArchived({ id: 'c1', lastMessageSeq: 10 }, a)).toBe(true);
    expect(isArchived({ id: 'c1', lastMessageSeq: 11 }, a)).toBe(false); // a new message brings it back
    expect(isArchived({ id: 'c2', lastMessageSeq: 1 }, a)).toBe(false);
  });

  test('unarchive, and each account keeps its own', () => {
    setArchived('u1', { id: 'c1', lastMessageSeq: 3 }, true);
    expect(archivedFor('u2')).toEqual({});
    setArchived('u1', { id: 'c1', lastMessageSeq: 3 }, false);
    expect(archivedFor('u1')).toEqual({});
  });

  test('a damaged file keeps only good entries', () => {
    const p = cleanPrefs({ archived: { u1: { c1: 5, c2: 'x', c3: -1 }, u2: 'bad' } });
    expect(p.archived).toEqual({ u1: { c1: 5 } });
  });
});
