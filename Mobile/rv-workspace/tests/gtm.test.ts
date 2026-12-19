/**
 * The GTM api calls exactly the endpoints RV web calls (no invented routes), and
 * sends only the fields the server reads.
 */
import { createGtmApi } from '../src/api/gtm';
import { leadListPath } from '../src/api/leads';
import type { Http } from '../src/api/http';

function fakeHttp() {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const answer = (path: string): unknown => {
    if (path.endsWith('/target')) return { target: { dailyFollowUps: 15 } };
    if (path === '/staff/calls/people') return { people: [{ userId: 'u1' }] };
    if (path.includes('/called-back')) return { call: { id: 'c1' } };
    if (path === '/staff/sales-coupons') return { coupon: { id: 'sc1' } };
    return { ok: true };
  };
  const http = {
    get: async (path: string) => { calls.push({ method: 'GET', path }); return answer(path); },
    post: async (path: string, body?: unknown) => { calls.push({ method: 'POST', path, body }); return answer(path); },
    put: async (path: string, body?: unknown) => { calls.push({ method: 'PUT', path, body }); return answer(path); },
  } as unknown as Http;
  return { http, calls };
}

test('every GTM call goes to the RV web endpoint', async () => {
  const { http, calls } = fakeHttp();
  const api = createGtmApi(http);
  await api.myDay();
  await api.noteCallTap('lead', 'L1');
  await api.teamActivity('2026-12-01', '2026-12-19');
  expect(await api.target()).toEqual({ dailyFollowUps: 15 });
  await api.setTarget('dailyNewLeads', 6);
  await api.metrics(30);
  await api.callSummary();
  expect(await api.callPeople()).toEqual([{ userId: 'u1' }]);
  await api.calls({ view: 'calls', status: 'missed', agent: 'u1' }, true);
  expect(await api.calledBack('c/1')).toEqual({ id: 'c1' });
  await api.rescueList('cur 1');
  await api.rescueQuote('L1');
  await api.rescueSend('L1', 25350);
  await api.coupons();
  expect(await api.makeCoupon({ productIds: ['p1'], type: 'percentage', value: 5 })).toEqual({ id: 'sc1' });
  expect(calls).toEqual([
    { method: 'GET', path: '/staff/sales-activity/me' },
    { method: 'POST', path: '/staff/sales-activity/calls', body: { source: 'lead', id: 'L1' } },
    { method: 'GET', path: '/staff/sales-activity/team?from=2026-12-01&to=2026-12-19' },
    { method: 'GET', path: '/staff/sales-activity/target' },
    { method: 'PUT', path: '/staff/sales-activity/target', body: { dailyNewLeads: 6 } },
    { method: 'GET', path: '/staff/gtm-metrics?days=30' },
    { method: 'GET', path: '/staff/calls/summary' },
    { method: 'GET', path: '/staff/calls/people' },
    { method: 'GET', path: '/staff/calls?view=calls&status=missed&agent=u1' },
    { method: 'POST', path: '/staff/calls/c%2F1/called-back', body: {} },
    { method: 'GET', path: '/staff/checkout-rescue?cursor=cur%201' },
    { method: 'GET', path: '/staff/checkout-rescue/L1/quote' },
    { method: 'POST', path: '/staff/checkout-rescue/L1/send', body: { expectedTotal: 25350 } },
    { method: 'GET', path: '/staff/sales-coupons' },
    { method: 'POST', path: '/staff/sales-coupons', body: { productIds: ['p1'], type: 'percentage', value: 5 } },
  ]);
});

test('Meta leads can be narrowed to one sheet tab (Follow-ups → projects from Meta ads)', () => {
  expect(leadListPath('meta', { view: 'all', tab: 'Project enquiries' })).toBe('/staff/meta-leads?view=all&tab=Project+enquiries');
  // Website leads never send a tab.
  expect(leadListPath('website', { view: 'all', tab: 'x' })).toBe('/staff/leads?view=all&status=open');
});
