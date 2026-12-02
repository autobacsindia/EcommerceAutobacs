import { insertMention, mentionIds, mentionMatches, mentionQuery, splitMentions } from '../src/lib/mentions';
import { person } from './fixtures';

const people = [person('u1', 'Me Myself'), person('u2', 'Priya Nair'), person('u3', 'Pavan Kumar'), person('u4', 'Sana Shaikh')];

test('finds the half-typed @name at the end only', () => {
  expect(mentionQuery('hi @pri')).toBe('pri');
  expect(mentionQuery('@')).toBe('');
  expect(mentionQuery('email a@b.com')).toBeNull();
  expect(mentionQuery('hi @priya done.')).toBeNull();
});

test('matches by any word, never myself', () => {
  expect(mentionMatches(people, 'p', 'u1').map((p) => p.id)).toEqual(['u2', 'u3']);
  expect(mentionMatches(people, 'kum', 'u1').map((p) => p.id)).toEqual(['u3']);
  expect(mentionMatches(people, 'me', 'u1')).toEqual([]);
});

test('insert swaps the query for the full name; ids kept only if the name survives', () => {
  const { text: t, caret } = insertMention('ping @pri', people[1]);
  expect(t).toBe('ping @Priya Nair ');
  expect(caret).toBe(t.length);
  expect(mentionIds(`${t}please`, [people[1]])).toEqual(['u2']);
  expect(mentionIds('ping please', [people[1]])).toEqual([]);
});

test('splits text into plain and highlighted mentions', () => {
  expect(splitMentions('hey @Priya Nair and @all!', ['Priya Nair'])).toEqual([
    { text: 'hey ', mention: false },
    { text: '@Priya Nair', mention: true },
    { text: ' and ', mention: false },
    { text: '@all', mention: true },
    { text: '!', mention: false },
  ]);
  expect(splitMentions('a (b) c', ['A.B (x)'])).toEqual([{ text: 'a (b) c', mention: false }]);
});

// Regression (owner, 2026-12-02): "I type @Am, it suggests people, but tapping one doesn't work."
// The pick replaced a "@…" at the END of the message, so a mention typed
// mid-sentence did nothing — or deleted every word after the caret.
test('mid-sentence: the picker reads the "@…" at the caret', () => {
  expect(mentionQuery('ask @pri about it.', 'ask @pri'.length)).toBe('pri');
  expect(mentionQuery('ask @pri about it.')).toBeNull();
});

test('mid-sentence: picking keeps the words after the caret and puts the caret after the name', () => {
  expect(insertMention('ask @pri about it.', people[1], 'ask @pri'.length)).toEqual({
    text: 'ask @Priya Nair about it.',
    caret: 'ask @Priya Nair '.length,
  });
  expect(insertMention('ask @priabout it', people[1], 'ask @pri'.length).text).toBe('ask @Priya Nair about it');
});

test('picking when the caret is not in a mention changes nothing', () => {
  expect(insertMention('no mention', people[1], 3)).toEqual({ text: 'no mention', caret: 3 });
});
