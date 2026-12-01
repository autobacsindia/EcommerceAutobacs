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
  const t = insertMention('ping @pri', people[1]);
  expect(t).toBe('ping @Priya Nair ');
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
