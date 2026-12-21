import { EMOJI_GROUPS, searchEmoji, withRecent } from '../src/lib/emoji';
import { liveTab, reactionTotal, reactorsOf, withReaction } from '../src/lib/reactions';
import { person } from './fixtures';

const people = [person('u1', 'Anu'), person('me', 'Sam'), person('u2', 'Ravi')];
const list = [
  { emoji: '👍', count: 3, userIds: ['u1', 'me', 'gone'] },
  { emoji: '🎉', count: 1, userIds: ['u2'] },
];

describe('who reacted', () => {
  test('one emoji lists only the people who used it, me first; All lists everyone', () => {
    expect(reactorsOf(list, people, 'me', '👍').map((r) => r.userId)).toEqual(['me', 'u1', 'gone']);
    expect(reactorsOf(list, people, 'me', '🎉').map((r) => r.person?.name)).toEqual(['Ravi']);
    expect(reactorsOf(list, people, 'me').map((r) => `${r.emoji}${r.userId}`)).toEqual(['👍me', '👍u1', '👍gone', '🎉u2']);
    expect(reactionTotal(list)).toBe(4);
  });
  test('someone who left the company still has a row', () => {
    expect(reactorsOf(list, people, 'me', '👍')[2].person).toBeNull();
  });
  test('the open tab falls back to All when that emoji is gone', () => {
    expect(liveTab(list, '🎉')).toBe('🎉');
    expect(liveTab([list[0]], '🎉')).toBeNull();
    expect(liveTab(list, null)).toBeNull();
  });
});

describe('my reaction, drawn at once', () => {
  test('different people can use different emoji, and I can add my own', () => {
    const next = withReaction(list, 'me', '🔥', true);
    expect(next.map((r) => r.emoji)).toEqual(['👍', '🎉', '🔥']);
    expect(next[0]).toBe(list[0]);
  });
  test('twice on is once; off with nobody left removes the emoji', () => {
    expect(withReaction(list, 'me', '👍', true)).toEqual(list);
    expect(withReaction(list, 'me', '👍', false)[0]).toEqual({ emoji: '👍', count: 2, userIds: ['u1', 'gone'] });
    expect(withReaction([{ emoji: '👍', count: 1, userIds: ['me'] }], 'me', '👍', false)).toEqual([]);
    expect(withReaction(list, 'me', '🚗', false)).toEqual(list);
  });
});

describe('emoji picker data', () => {
  const all = EMOJI_GROUPS.flatMap((g) => g.items.map(([e]) => e));
  test('no emoji twice, and each is one the server accepts (a single emoji)', () => {
    expect(new Set(all).size).toBe(all.length);
    const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
    // Same two rules as Back-end/server/utils/reactions.js normalizeEmoji.
    const bad = all.filter((e) => [...seg.segment(e)].length !== 1 || !/^[\p{Extended_Pictographic}\p{Emoji_Component}]+$/u.test(e) || !/\p{Extended_Pictographic}/u.test(e));
    expect(bad).toEqual([]);
  });
  test('search by the words staff use', () => {
    expect(searchEmoji('thanks')).toContain('🙏');
    expect(searchEmoji('delivery')).toContain('🚚');
    expect(searchEmoji('birthday cake')[0]).toBe('🎂');
    expect(searchEmoji('  ')).toEqual([]);
    expect(searchEmoji('zzzz')).toEqual([]);
  });
  test('recent: newest first, no repeats, capped', () => {
    expect(withRecent(['👍', '🔥'], '🔥')).toEqual(['🔥', '👍']);
    expect(withRecent(['1', '2', '3'], '4', 3)).toEqual(['4', '1', '2']);
  });
});
