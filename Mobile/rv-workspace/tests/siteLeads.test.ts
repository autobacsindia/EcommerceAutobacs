import { createMockSiteLeadsApi, createSiteLeadsApi } from '../src/api/siteLeads';
import { ApiError, type Http } from '../src/api/http';
import { marketingPaths } from '../src/api/marketing';
import { filterQuery, listFilters } from '../src/lib/listFilters';
import { bulkClaimText, bulkStatusText, cancelNote, contactIds, customerBadge, customerValue, leadJourney, nextStatuses, realEmail, type SiteLead } from '../src/lib/siteLeads';

function fakeHttp(answer: unknown = {}) {
  const calls: [string, string, unknown?][] = [];
  const on = (m: string) => async (path: string, body?: unknown) => { calls.push(body === undefined ? [m, path] : [m, path, body]); return answer; };
  return { http: { get: on('GET'), post: on('POST'), patch: on('PATCH') } as unknown as Http, calls };
}
const lead = (p: Partial<SiteLead> = {}): SiteLead => ({ _id: 'l1', status: 'new', createdAt: '2026-12-01T00:00:00Z', ...p });

test('every request is the one RV web sends', async () => {
  const { http, calls } = fakeHttp();
  const api = createSiteLeadsApi(http);
  await api.claim('a/1', 'r1');
  await api.release('l1');
  await api.assign('l1', 'r2');
  await api.setStatus('l1', 'contacted', 'r1');
  await api.logContact('l1', { type: 'call', notes: ' rang ', repId: 'r1' });
  await api.bulkClaim(['l1', 'l2'], 'r1');
  await api.bulkStatus(['l1'], 'lost');
  expect(calls).toEqual([
    ['POST', '/leads/a%2F1/claim', { repId: 'r1' }],
    ['POST', '/leads/l1/release', {}],
    ['POST', '/leads/l1/assign', { repId: 'r2' }],
    ['PATCH', '/leads/l1/status', { status: 'contacted', repId: 'r1' }],
    ['POST', '/leads/l1/activity', { type: 'call', notes: 'rang', repId: 'r1' }],
    ['POST', '/leads/bulk/claim', { leadIds: ['l1', 'l2'], repId: 'r1' }],
    ['POST', '/leads/bulk/status', { leadIds: ['l1'], status: 'lost' }],
  ]);
  await expect(api.reps()).resolves.toEqual([]);
  await expect(api.stats()).resolves.toEqual({});
});

test('steps go forward or to lost; won and lost offer nothing', () => {
  expect(nextStatuses('new')).toEqual(['contacted', 'qualified', 'lost']);
  expect(nextStatuses('qualified')).toEqual(['lost']);
  for (const s of ['won', 'lost', 'odd']) expect(nextStatuses(s)).toEqual([]);
});

test('bulk answers say what was skipped and why', () => {
  expect(bulkClaimText({ claimed: ['a'], skipped: ['b', 'c'] }, 'Anoop')).toBe('1 lead claimed for Anoop. 2 leads skipped: already claimed by someone.');
  expect(bulkStatusText({ successful: ['a', 'b'], blocked: ['c'], failed: ['d'] }, 'Lost')).toBe('2 leads marked lost. 1 lead skipped: that step is not allowed from where they are now. 1 lead could not be changed.');
  expect(bulkStatusText({}, 'Contacted')).toBe('0 leads marked contacted.');
});

test('the new filters go to the server under its own names', () => {
  const defs = listFilters.siteLeads([{ value: 'r1', label: 'Anoop' }]);
  const f = filterQuery(defs, { rep: 'r1', followUpDue: 'true', neverContacted: 'true', reopened: 'true', source: 'whatsapp_chat', days: 'custom', daysFrom: '2026-12-01', daysTo: '2026-12-05' }, '', '2026-12-29');
  const url = marketingPaths.leads(1, 'all', 'active', '', f);
  for (const part of ['rep=r1', 'followUpDue=true', 'neverContacted=true', 'reopened=true', 'source=whatsapp_chat', 'createdFrom=2026-12-01', 'createdTo=2026-12-05']) expect(url).toContain(part);
  expect(filterQuery(listFilters.siteLeads(), { rep: 'r1' }, '')).toEqual({});
});

test('who the customer is', () => {
  expect(realEmail('m98@phone.autobacs.invalid')).toBe('');
  expect(realEmail(' a@b.in ')).toBe('a@b.in');
  expect([customerBadge({ hasPurchased: true, reopenCount: 1 }), customerBadge({ reopenCount: 1 }), customerBadge({ hasPurchased: true }), customerBadge({})]).toEqual(['Returning customer', 'Reopened', 'Customer', null]);
  expect(customerValue({ _id: 'u', paidOrderCount: 2, totalSpentPaise: 50_00_000 }, (d) => d)).toEqual({ vip: true, lines: ['₹50,000 spent · 2 paid orders'] });
  expect(customerValue({ _id: 'u' }, (d) => d)).toBeNull();
});

test('journey: signals stay in their cycle, contacts go by date, an order to the latest cycle that names it', () => {
  const l = lead({
    status: 'contacted', reopenCount: 1, cycleStartedAt: '2026-12-10T00:00:00Z',
    cycles: [{ startedAt: '2026-11-01T00:00:00Z', closedAt: '2026-11-20T00:00:00Z', outcome: 'won', convertedOrder: { _id: 'o1' }, sources: [{ type: 'consultation', capturedAt: '2026-11-01T00:00:00Z' }] }],
    sources: [{ type: 'order_cancelled', refModel: 'Order', ref: { _id: 'o1' }, capturedAt: '2026-12-10T00:00:00Z', snapshot: { cancelledBy: 'customer', wasPaid: true } }],
    activities: [{ type: 'call', at: '2026-11-05T00:00:00Z', notes: 'first' }, { type: 'note', at: '2026-12-11T00:00:00Z', notes: 'second', by: { _id: 'u', name: 'Asha' } }],
  });
  const [now, before] = leadJourney(l, [{ _id: 'o1', orderNumber: 'AB-1', totalAmount: 900, status: 'cancelled', createdAt: '2026-11-19T00:00:00Z' }]);
  expect([now.cycleNo, now.outcome, before.cycleNo, before.outcome]).toEqual([2, 'open', 1, 'won']);
  expect(now.events.map((e) => e.title)).toEqual(['Note · Asha', 'Order cancelled', 'Order AB-1 · ₹900']);
  expect(now.events[1].detail).toBe('by customer, was paid');
  expect(before.events.map((e) => e.detail ?? e.title)).toEqual(['first', 'Consultancy']);
  expect(leadJourney(lead())).toEqual([expect.objectContaining({ cycleNo: 1, outcome: 'open', events: [] })]);
  expect(cancelNote(undefined)).toBe('');
});

test('a logged contact is found by its kind and words', () => {
  const l = lead({ activities: [{ _id: 'a1', type: 'call', at: 't', notes: 'rang' }, { _id: 'a2', type: 'note', at: 't', notes: 'rang' }] });
  expect(contactIds(l, 'call', (s) => s === 'rang')).toEqual(['a1']);
});

test('demo: a claimed lead refuses a second claim, as the server does', async () => {
  const api = createMockSiteLeadsApi([lead()]);
  await api.claim('l1', 'r1');
  await expect(api.claim('l1', 'r2')).rejects.toEqual(new ApiError('Lead is already claimed by another rep', 409));
  await expect(api.bulkClaim(['l1'], 'r2')).resolves.toEqual({ claimed: [], skipped: ['l1'] });
  await api.setStatus('l1', 'lost');
  await expect(api.setStatus('l1', 'contacted')).rejects.toMatchObject({ status: 400 });
});
