import { createAdminDeskApi, type TicketMessage } from '../src/api/adminDesk';
import { ApiError, type Http } from '../src/api/http';
import { nextStatuses, replyLate, REPLY_SETTLE_MS, reviewerName, sentIds, TICKET_STATUS, ticketQuery } from '../src/lib/adminDesk';
import { accessFor } from '../src/lib/roles';
import { createSendGuard, STILL_CHECKING } from '../src/lib/sendOnce';
import { sectionsFor } from '../src/lib/sections';
import type { Me } from '../src/api';

const msg = (p: Partial<TicketMessage>): TicketMessage => ({ _id: 'm', direction: 'outbound', visibility: 'public', bodyText: '', createdAt: '', ...p });

test('only the admin gets the three screens', () => {
  const ids = (me: unknown) => sectionsFor(accessFor(me as Me), me as Me).map((s) => s.id).filter((id) => ['support', 'product-reviews', 'stock-requests'].includes(id));
  expect(ids({ role: 'admin', staff: null })).toHaveLength(3);
  expect(ids({ role: 'staff', staff: { team: 'marketing', teamLabel: 'M', isHead: true, roleLabel: null, canSell: false } })).toEqual([]);
});

test('tabs, steps and the late mark', () => {
  expect([ticketQuery('all'), ticketQuery('unassigned'), ticketQuery('resolved')]).toEqual([{}, { assignee: 'unassigned', status: 'open' }, { status: 'resolved' }]);
  expect(nextStatuses('closed')).toEqual([{ value: 'open', label: 'Open' }]);
  expect(nextStatuses('made-up')).toEqual([]);
  for (const s of Object.keys(TICKET_STATUS)) expect(nextStatuses(s).map((x) => x.value)).not.toContain(s);
  expect(replyLate({ firstResponseDueAt: '2026-01-01' }, Date.parse('2026-01-02'))).toBe(true);
  expect(replyLate({ firstResponseDueAt: '2026-01-01', firstRespondedAt: '2026-01-01' }, Date.parse('2026-01-02'))).toBe(false);
  expect(reviewerName({ guestName: '', user: { name: 'Anu' } } as never)).toBe('Anu');
});

test('our reply is found inside the email; a note only as typed; never the customer’s own words', () => {
  const list = [
    msg({ _id: 'reply', bodyText: 'Hi Anu,\n\nIt ships &amp; lands\nMonday.\n\nTeam Autobacs' }),
    msg({ _id: 'theirs', direction: 'inbound', bodyText: 'It ships & lands Monday.' }),
    msg({ _id: 'note', visibility: 'internal', bodyText: 'It ships &amp; lands Monday.' }),
    msg({ _id: 'longer', visibility: 'internal', bodyText: 'Told them: It ships & lands Monday.' }),
  ];
  expect(sentIds(list, 'It ships & lands Monday.', false)).toEqual(['reply']);
  expect(sentIds(list, 'It ships & lands Monday.', true)).toEqual(['note']);
});

describe('a customer gets a reply once', () => {
  const setup = (outcome: () => unknown) => {
    let clock = 0;
    const messages: TicketMessage[] = [];
    const post = jest.fn(async () => { const r = outcome(); if (r instanceof Error) throw r; return {}; });
    const api = createAdminDeskApi({ post, get: async () => ({ data: { ticket: {}, messages } }) } as unknown as Http);
    const guard = createSendGuard(() => clock);
    const press = () => guard.run({ key: 't', what: 'Hello', send: () => api.reply('t', 'Hello', false), list: async () => sentIds((await api.ticket('t')).messages, 'Hello', false), settleMs: REPLY_SETTLE_MS });
    return { press, post, messages, later: (ms: number) => { clock += ms; } };
  };
  test('pressed twice', async () => {
    const s = setup(() => ({}));
    await expect(Promise.all([s.press(), s.press()])).resolves.toEqual(['sent', 'busy']);
    expect(s.post).toHaveBeenCalledTimes(1);
  });
  test('the answer was lost: waits for the mail worker, then finds it and does not send again', async () => {
    const s = setup(() => new ApiError('lost', 0, 'TIMEOUT'));
    await expect(s.press()).rejects.toThrow('cannot tell');
    s.later(10_000);
    await expect(s.press()).rejects.toThrow(STILL_CHECKING);
    s.messages.push(msg({ _id: 'x', bodyText: 'Hi,\n\nHello\n\nTeam' }));
    await expect(s.press()).resolves.toBe('found');
    expect(s.post).toHaveBeenCalledTimes(1);
  });
  test('a refusal is shown and can be tried again at once', async () => {
    let refuse = true;
    const s = setup(() => (refuse ? new ApiError('Ticket not found.', 404) : {}));
    await expect(s.press()).rejects.toThrow('Ticket not found.');
    refuse = false;
    await expect(s.press()).resolves.toBe('sent');
  });
});

test('the requests are RV web’s', async () => {
  const calls: unknown[] = [];
  const on = (m: string) => async (path: string, body?: unknown) => { calls.push(body === undefined ? [m, path] : [m, path, body]); return {}; };
  const api = createAdminDeskApi({ get: on('GET'), post: on('POST'), put: on('PUT'), patch: on('PATCH') } as unknown as Http);
  await expect(api.tickets({ status: 'open', q: 'a b' }, 2)).resolves.toEqual({ rows: [], counts: null, page: 2, pages: 1 });
  await api.reply('t1', ' Hi ', true);
  await api.setTicket('t1', { status: 'resolved' });
  await api.reviews('pending', 'lowest', 1);
  await api.reviews('all', 'newest', 1);
  await api.decideReview('r1', true);
  await api.decideReview('r1', false);
  await api.stock('backorder', 'notified', 3);
  await api.requesters({ product: { _id: 'p', name: '' }, variantId: 'v' }, 'restock', 'pending');
  await api.requesters({ product: { _id: 'p', name: '' }, variantId: null }, 'restock', 'pending');
  expect(calls).toEqual([
    ['GET', '/support/admin/tickets?status=open&q=a+b&page=2'],
    ['POST', '/support/admin/tickets/t1/reply', { message: 'Hi', internal: true }],
    ['PATCH', '/support/admin/tickets/t1', { status: 'resolved' }],
    ['GET', '/reviews/admin?page=1&limit=10&sortBy=rating&order=asc&status=pending'],
    ['GET', '/reviews/admin?page=1&limit=10&sortBy=createdAt&order=desc'],
    ['PUT', '/reviews/r1/approve', {}],
    ['PUT', '/reviews/r1/reject', {}],
    ['GET', '/stock-notifications/admin?kind=backorder&status=notified&page=3&limit=25'],
    ['GET', '/stock-notifications/admin/requesters?productId=p&kind=restock&status=pending&variantId=v'],
    ['GET', '/stock-notifications/admin/requesters?productId=p&kind=restock&status=pending'],
  ]);
});
