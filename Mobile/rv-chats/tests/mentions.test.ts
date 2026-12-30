import {
  allMatches, highlightNames, insertMention, mayMentionAll, mentionableTeams, mentionedTeams, mentionIds, mentionMatches, mentionQuery, saysAll, splitMentions, teamMatches, TEAMS,
} from '../src/lib/mentions';
import { chan, msg, person } from './fixtures';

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

describe('@all and @team follow the website’s rule', () => {
  const staff = person('u1', 'Me');
  const space = (audience: string, teams?: string[]) => chan({ kind: 'space', audience, teams });

  test('@all: anywhere, but in the whole-company space only for the admin and team heads', () => {
    expect(mayMentionAll(space('all'), staff)).toBe(false);
    expect(mayMentionAll(space('all'), null)).toBe(false);
    expect(mayMentionAll(space('all'), person('h', 'Head', { isHead: true }))).toBe(true);
    expect(mayMentionAll(space('all'), person('a', 'Admin', { role: 'admin' }))).toBe(true);
    for (const a of ['team', 'members', 'teams']) expect(mayMentionAll(space(a), staff)).toBe(true);
    expect(mayMentionAll(chan({ kind: 'dm' }), staff)).toBe(true);
    expect(mayMentionAll(undefined, person('a', 'Admin', { role: 'admin' }))).toBe(false);
  });

  test('teams: company and team spaces; the two teams of a pair chat; never a group or a direct message', () => {
    expect(mentionableTeams(space('all'))).toEqual(TEAMS);
    expect(mentionableTeams(space('team'))).toEqual(TEAMS);
    expect(mentionableTeams(space('teams', ['sales', 'hr']))).toEqual(['sales', 'hr']);
    expect(mentionableTeams(space('teams'))).toEqual([]);
    expect(mentionableTeams(space('members'))).toEqual([]);
    expect(mentionableTeams(chan({ kind: 'dm', group: true }))).toEqual([]);
    expect(mentionableTeams(undefined)).toEqual([]);
  });

  test('the picker finds them; the sales team is written @gtm', () => {
    expect(teamMatches(TEAMS, 'gt')).toEqual(['sales']);
    expect(teamMatches(TEAMS, '')).toHaveLength(3);
    expect(teamMatches([], 'hr')).toEqual([]);
    expect([allMatches(''), allMatches('al'), allMatches('ally')]).toEqual([true, true, false]);
  });

  test('sent only while the words are still in the message', () => {
    expect(mentionedTeams('hi @gtm', ['sales', 'hr'])).toEqual(['sales']);
    expect(mentionedTeams('hi', ['sales'])).toEqual([]);
    expect(['@all come', 'hey @All!'].every(saysAll)).toBe(true);
    expect(['mail me@all.in', '@allan', 'all'].some(saysAll)).toBe(false);
  });

  test('highlighted only when the message carries it', () => {
    expect(highlightNames(msg(), ['Priya'])).toEqual(['Priya']);
    expect(highlightNames(msg({ mentionAll: true, mentionTeams: ['sales'] }), ['Priya'])).toEqual(['Priya', 'gtm', 'all']);
  });
});
