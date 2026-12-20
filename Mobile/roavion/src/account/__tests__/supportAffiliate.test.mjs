/**
 * Support requests, affiliate view, profile photo and date helpers. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canReply, ticketStatus, toTicket, toTicketMessage } from '../supportRules.ts';
import { affiliateLink, affiliateStatusCopy, rupeesFromPaise, toAffiliateView } from '../affiliateRules.ts';
import { avatarFileName, avatarMime, avatarProblem } from '../avatarRules.ts';
import { shortDate } from '../format.ts';

test('ticket status words match the website', () => {
  assert.deepEqual(ticketStatus('pending_customer'), { label: 'Awaiting your reply', tone: 'gold' });
  assert.equal(ticketStatus('open').label, 'In progress');
  assert.equal(ticketStatus('closed').tone, 'grey');
  assert.equal(canReply('closed'), false);
  assert.equal(canReply('resolved'), true);
});

test('tickets and messages parse defensively', () => {
  assert.equal(toTicket({}), null);
  const t = toTicket({ reference: 'TKT-1', status: 'new', createdAt: '2026-12-01T00:00:00Z' });
  assert.equal(t.subject, 'Support request');
  assert.equal(t.lastMessageAt, '2026-12-01T00:00:00Z');
  assert.equal(toTicketMessage({ direction: 'outbound', author: { name: 'Riya', isAgent: true }, bodyText: 'Hi' }).author, 'Riya');
  const mine = toTicketMessage({ direction: 'inbound', author: { name: 'Asha', isAgent: false }, bodyText: ' Hello ' });
  assert.equal(mine.fromUs, false);
  assert.equal(mine.author, 'You');
  assert.equal(mine.body, 'Hello');
});

test('affiliate view: not an affiliate, and an active one with earnings in paise', () => {
  assert.deepEqual(toAffiliateView({ affiliate: null, needsEmailVerification: true }).affiliate, null);
  assert.equal(toAffiliateView({ affiliate: null, needsEmailVerification: true }).needsEmailVerification, true);
  const v = toAffiliateView({
    affiliate: { code: 'ASHA10', name: 'Asha', status: 'active', commissionPercent: 5, discountPercent: 0 },
    summary: { pending: { netPaise: 12345 }, paid: { netPaise: 100000 } },
    payableBalancePaise: 0, minPayoutPaise: 100000,
  });
  assert.equal(v.affiliate.code, 'ASHA10');
  assert.equal(v.earnings.pendingPaise, 12345);
  assert.equal(v.earnings.approvedPaise, 0);
  assert.equal(rupeesFromPaise(12345), 123);
  assert.equal(rupeesFromPaise(-5), 0);
  assert.equal(affiliateLink('https://www.autobacsindia.com/', 'ASHA 10'), 'https://www.autobacsindia.com/?ref=ASHA%2010');
  assert.equal(affiliateLink('https://x.com', null), '');
  assert.match(affiliateStatusCopy('pending').title, /under review/);
  assert.match(affiliateStatusCopy('suspended').title, /paused/);
});

test('profile photo: same limits as the server upload', () => {
  assert.equal(avatarProblem({ uri: 'file:///a.jpg', mimeType: 'image/jpeg', fileSize: 500_000, width: 800, height: 800 }), '');
  assert.match(avatarProblem({ uri: 'file:///a.heic', mimeType: 'image/heic' }), /JPG, PNG or WebP/);
  assert.match(avatarProblem({ uri: 'file:///a.png', mimeType: 'image/png', fileSize: 4 * 1024 * 1024 }), /3 MB/);
  assert.match(avatarProblem({ uri: 'file:///a.png', mimeType: 'image/png', width: 5000, height: 100 }), /too large/);
  assert.equal(avatarMime({ uri: 'file:///x/photo.PNG' }), 'image/png');
  assert.equal(avatarMime({ uri: 'file:///x/photo.jpg', mimeType: 'image/jpg' }), 'image/jpeg');
  assert.equal(avatarFileName({ uri: 'a.webp', mimeType: 'image/webp' }), 'avatar.webp');
  assert.equal(avatarFileName({ uri: 'a.jpg' }), 'avatar.jpg');
});

test('shortDate tolerates missing and bad dates', () => {
  assert.equal(shortDate(''), '');
  assert.equal(shortDate('not a date'), '');
  assert.match(shortDate('2026-12-19T10:00:00Z'), /2026/);
});
