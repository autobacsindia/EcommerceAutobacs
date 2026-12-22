import { createGtmApi } from '../src/api/gtm';
import { createMockGtmApi } from '../src/api/gtmMock';
import { createPartnersApi } from '../src/api/partners';
import type { Http } from '../src/api/http';
import { partnerRolesOf } from '../src/lib/partners';
import { askedPercent, sentLine, sentOf, type ReviewSent, type ReviewWhatsApp } from '../src/lib/reviewWhatsApp';

const sent: ReviewSent = { at: 'T', byName: 'Divya', status: 'sent' };
const open: ReviewWhatsApp = { delivered: true, sent: null, blocked: null, googleIncluded: false };

test('never "sent" before the server says so', () => {
  expect(sentOf(undefined, undefined)).toBeNull();
  expect(sentOf(open, undefined)).toBeNull();
  // Not sent (daily limit…): the button stays, so it can be tried again.
  expect(sentOf(open, { outcome: 'not_sent', message: 'x', sent: null })).toBeNull();
  expect(sentOf(open, { outcome: 'sent', message: 'x', sent })).toEqual(sent);
  expect(sentOf({ ...open, sent }, undefined)).toEqual(sent);
});

test('the line says what really happened', () => {
  const f = (x: string) => x;
  expect(sentLine(sent, f)).toBe('Review request sent on T by Divya.');
  expect(sentLine({ ...sent, status: 'failed' }, f)).toContain('WhatsApp refused it');
  expect(sentLine({ ...sent, status: 'retrying', byName: '' }, f)).toBe('Review request is being sent, T.');
});

test('a second press answers "already" with the first message', async () => {
  const api = createMockGtmApi();
  expect((await api.sendReviewWhatsApp('oX')).outcome).toBe('sent');
  expect((await api.sendReviewWhatsApp('oX')).outcome).toBe('already');
  expect((await api.reviewWhatsApp('oX')).sent?.status).toBe('sent');
});

test('percent asked, with nothing delivered', () => {
  expect(askedPercent({ asked: 0, delivered: 0 })).toBeNull();
  expect(askedPercent({ asked: 1, delivered: 3 })).toBe(33);
});

test('review, on-call and partner role calls go to the RV web endpoints', async () => {
  const calls: unknown[][] = [];
  const rec = (m: string) => async (p: string, body?: unknown) => { calls.push(body === undefined ? [m, p] : [m, p, body]); return { onCall: { userId: null }, account: { id: 'a1' } }; };
  const http = { get: rec('GET'), post: rec('POST'), put: rec('PUT'), patch: rec('PATCH') } as unknown as Http;
  const api = createGtmApi(http);
  await api.reviewWhatsApp('o/1');
  await api.sendReviewWhatsApp('o1');
  await api.reviewStats();
  expect(await api.onCall()).toEqual({ userId: null });
  await api.setOnCall('');
  expect(await createPartnersApi(http).setAccountRoles('a1', { warehouse: true, buyer: false })).toEqual({ id: 'a1' });
  expect(calls).toEqual([
    ['GET', '/staff/sales-inbox/reviews/o%2F1/whatsapp'],
    ['POST', '/staff/sales-inbox/reviews/o1/whatsapp', {}],
    ['GET', '/staff/sales-inbox/reviews/stats'],
    ['GET', '/staff/sales-activity/on-call'],
    ['PUT', '/staff/sales-activity/on-call', { userId: '' }],
    ['PATCH', '/procurement/partners/accounts/a1/roles', { warehouse: true, buyer: false }],
  ]);
});

test('a partner account made before roles existed is a warehouse partner only', () => {
  expect(partnerRolesOf({})).toEqual({ warehouse: true, buyer: false });
  expect(partnerRolesOf({ roles: { warehouse: false, buyer: true } })).toEqual({ warehouse: false, buyer: true });
});
