/**
 * Rexa in the app — outfit, reading the server's answer, links, history.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FALLBACK_ERROR, foldReply, historyFrom, isFestivalLive, lookFor, moodAfterReply, moodForDraft,
  orderRoute, parseSse, percentOff, phaseText, productRoute, safeMore, searchRoute, wordsFor,
} from '../rules.ts';

const NOW = Date.parse('2026-12-13T10:00:00Z');
const xmas = { themeKey: 'christmas', startsAt: '2026-11-16T12:51:00.000Z', endsAt: '2026-12-31T18:29:00.000Z' };

test('look: Santa hat only while the Christmas theme is inside its dates', () => {
  assert.equal(lookFor(xmas, NOW), 'christmas');
  assert.equal(lookFor({ ...xmas, endsAt: '2026-12-01T00:00:00Z' }, NOW), 'regular');
  assert.equal(lookFor({ ...xmas, startsAt: '2027-01-01T00:00:00Z' }, NOW), 'regular');
  assert.equal(lookFor({ ...xmas, themeKey: 'diwali' }, NOW), 'regular');
  assert.equal(lookFor(null, NOW), 'regular');
  assert.equal(isFestivalLive({ themeKey: 'christmas', startsAt: null, endsAt: null }, NOW), true);
});

const sse = [
  ': ping',
  '',
  'event: status',
  'data: {"phase":"looking"}',
  '',
  'event: delta',
  'data: {"text":"Here are "}',
  '',
  'event: delta',
  'data: {"text":"some picks"}',
  '',
  'event: broken',
  'data: {not json',
  '',
  'event: cards',
  'data: {"products":[{"id":"p1","name":"Bull bar","brand":"ARB","price":45000,"mrp":50000,"stock":"in","href":"/products/bull-bar","image":null},{"id":"bad"}],"more":{"href":"/products/search?q=hilux%20bar","total":12}}',
  '',
  'event: actions',
  'data: {"team":true,"signIn":false}',
  '',
  'event: done',
  'data: {"mood":"happy"}',
  '',
].join('\n');

test('parseSse skips comments and malformed events', () => {
  const events = parseSse(sse);
  assert.deepEqual(events.map((e) => e.event), ['status', 'delta', 'delta', 'cards', 'actions', 'done']);
});

test('foldReply builds one answer; prices only from valid server cards', () => {
  const r = foldReply(parseSse(sse));
  assert.equal(r.text, 'Here are some picks');
  assert.equal(r.cards.length, 1);
  assert.equal(r.cards[0].price, 45000);
  assert.deepEqual(r.more, { href: '/products/search?q=hilux%20bar', total: 12 });
  assert.equal(r.team, true);
  assert.equal(r.looked, true);
  assert.equal(r.error, false);
});

test('foldReply: replace wins, error carries the server message, empty answer is an error', () => {
  const replaced = foldReply(parseSse('event: delta\ndata: {"text":"₹999 maybe"}\n\nevent: replace\ndata: {"text":"Checked it"}\n\n'));
  assert.equal(replaced.text, 'Checked it');
  const err = foldReply(parseSse('event: error\ndata: {"code":"429","message":"Slow down"}\n\n'));
  assert.equal(err.error, true);
  assert.equal(err.text, 'Slow down');
  const empty = foldReply([]);
  assert.equal(empty.error, true);
  assert.equal(empty.text, FALLBACK_ERROR);
});

test('safeMore only allows the store search', () => {
  assert.equal(safeMore({ href: 'https://evil.example/x' }), null);
  assert.deepEqual(safeMore({ href: '/products/search?q=a', total: -1 }), { href: '/products/search?q=a', total: null });
});

test('links map website paths to app routes', () => {
  assert.equal(productRoute('/products/bull-bar'), '/product/bull-bar');
  assert.equal(productRoute('/products/search'), null);
  assert.equal(productRoute('https://x.com/products/a'), null);
  assert.equal(orderRoute('/orders/abc123'), '/order/abc123');
  assert.equal(orderRoute('/orders/../x'), null);
  assert.equal(searchRoute({ href: '/products/search?q=hilux%20bar', total: 3 }), '/search?q=hilux%20bar');
  assert.equal(percentOff({ price: 45000, mrp: 50000 }), 10);
  assert.equal(percentOff({ price: 50000, mrp: 45000 }), null);
  assert.equal(percentOff({ price: 100, mrp: null }), null);
});

test('history: last 8 finished turns, no errors or pending', () => {
  const turns = Array.from({ length: 12 }, (_, i) => ({ id: i, from: i % 2 ? 'rexa' : 'you', text: `t${i}` }));
  turns.push({ id: 99, from: 'rexa', text: '', pending: true });
  turns.push({ id: 100, from: 'rexa', text: 'oops', error: true });
  const h = historyFrom(turns);
  assert.equal(h.length, 8);
  assert.equal(h[0].text, 't4');
  assert.equal(h[7].role, 'assistant');
});

test('moods and status words match the website', () => {
  assert.equal(moodAfterReply({ sorry: true, cards: 3, id: 1 }), 'sorry');
  assert.equal(moodAfterReply({ sorry: false, cards: 2, id: 1 }), 'wow');
  assert.equal(moodForDraft(''), null);
  assert.equal(moodForDraft('my order is late'), 'sorry');
  assert.equal(moodForDraft('thar lift kit'), 'cool');
  assert.equal(moodForDraft('xyz'), 'thinking');
  assert.equal(phaseText('looking', false, 'x'), 'Raiding the warehouse…');
  assert.equal(phaseText('online', true, 'x'), 'Ooh, typing… I’m watching 👀');
  assert.equal(phaseText('online', false, 'tag'), 'tag');
  assert.match(wordsFor('christmas').greeting('Anu'), /Ho ho ho, Anu/);
});
