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
  expect(await api.calledBack('c/1', 'answered')).toEqual({ id: 'c1' });
  await api.rescueList('cur 1');
  await api.rescueQuote('L1');
  await api.rescueSend('L1', 25350);
  await api.coupons();
  expect(await api.makeCoupon({ name: 'Gift', customerPhone: '9847012345', customerName: '', type: 'percentage', value: 5, minOrder: 25000, expiresInMinutes: 30 })).toEqual({ id: 'sc1' });
  await api.shareCoupon('sc/1', 'whatsapp');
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
    { method: 'POST', path: '/staff/calls/c%2F1/called-back', body: { result: 'answered' } },
    { method: 'GET', path: '/staff/checkout-rescue?cursor=cur%201' },
    { method: 'GET', path: '/staff/checkout-rescue/L1/quote' },
    { method: 'POST', path: '/staff/checkout-rescue/L1/send', body: { expectedTotal: 25350 } },
    { method: 'GET', path: '/staff/sales-coupons' },
    { method: 'POST', path: '/staff/sales-coupons', body: { name: 'Gift', customerPhone: '9847012345', customerName: '', type: 'percentage', value: 5, minOrder: 25000, expiresInMinutes: 30 } },
    { method: 'POST', path: '/staff/sales-coupons/sc%2F1/share', body: { channel: 'whatsapp' } },
  ]);
});

test('Meta leads can be narrowed to one sheet tab (Follow-ups → projects from Meta ads)', () => {
  expect(leadListPath('meta', { view: 'all', tab: 'Project enquiries' })).toBe('/staff/meta-leads?view=all&tab=Project+enquiries');
  // Website leads never send a tab.
  expect(leadListPath('website', { view: 'all', tab: 'x' })).toBe('/staff/leads?view=all&status=open');
});

test('WhatsApp chats and the sales inbox call RV web’s endpoints; a send carries its key', async () => {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const forms: FormData[] = [];
  const http = {
    get: async (path: string) => { calls.push({ method: 'GET', path }); return path.endsWith('/people') ? { people: [] } : { chat: { phone: 'p' } }; },
    post: async (path: string, body?: unknown) => { calls.push({ method: 'POST', path, body }); return { chat: { phone: 'p' }, outcome: 'sent' }; },
    upload: async (path: string, form: FormData) => { calls.push({ method: 'UPLOAD', path }); forms.push(form); return { outcome: 'sent', chat: null }; },
    authHeader: async () => ({ Authorization: 'Bearer t' }),
  } as unknown as Http;
  const api = createGtmApi(http, { baseUrl: 'https://api.example.test/api/v1', isWeb: false });
  const P = '+919800000401';
  await api.chatSummary();
  await api.chats({ filter: 'mine', q: 'anu' });
  expect(await api.chat(P)).toEqual({ phone: 'p' });
  await api.chatPeople();
  await api.pauseChat(P, 'pause');
  await api.hideChat(P, 'unhide');
  await api.moveChat(P, 'u2');
  await api.templates(true);
  await api.sendReply(P, { text: 'Hello' }, 'send-1');
  await api.sendReply(P, { template: 'quote', params: ['Anu'] }, 'send-2');
  await api.sendPhoto(P, { uri: 'file:///p.jpg', mimeType: 'image/jpeg' }, 'caption', 'key-photo-1');
  await api.translateMessage(P, 'm1');
  await api.translateReply(P, 'Hi', 'ml');
  await api.inboxCounts();
  await api.inbox({ tab: 'whatsapp', view: 'all', q: '' });
  await api.reviews();
  await api.reviewAsked('o1', 'call');
  const E = '/staff/whatsapp-chats/%2B919800000401';
  expect(calls).toEqual([
    { method: 'GET', path: '/staff/whatsapp-chats/summary' },
    { method: 'GET', path: '/staff/whatsapp-chats?filter=mine&q=anu' },
    { method: 'GET', path: E },
    { method: 'GET', path: '/staff/whatsapp-chats/people' },
    { method: 'POST', path: `${E}/pause`, body: {} },
    { method: 'POST', path: `${E}/unhide`, body: {} },
    { method: 'POST', path: `${E}/owner`, body: { userId: 'u2' } },
    { method: 'GET', path: '/staff/whatsapp-chats/templates?fresh=1' },
    { method: 'POST', path: `${E}/reply`, body: { text: 'Hello', clientKey: 'send-1' } },
    { method: 'POST', path: `${E}/reply`, body: { template: 'quote', params: ['Anu'], clientKey: 'send-2' } },
    { method: 'UPLOAD', path: `${E}/reply-photo` },
    { method: 'POST', path: `${E}/messages/m1/translate`, body: {} },
    { method: 'POST', path: `${E}/translate-reply`, body: { text: 'Hi', language: 'ml' } },
    { method: 'GET', path: '/staff/sales-inbox/counts' },
    { method: 'GET', path: '/staff/sales-inbox?tab=whatsapp' },
    { method: 'GET', path: '/staff/sales-inbox/reviews' },
    { method: 'POST', path: '/staff/sales-inbox/reviews/o1/asked', body: { via: 'call' } },
  ]);
  expect(forms[0].get('clientKey')).toBe('key-photo-1');
  expect(forms[0].get('caption')).toBe('caption');
  expect(forms[0].get('photo')).toBeTruthy();
  expect(await api.mediaSource(P, 'm 1')).toEqual({
    uri: 'https://api.example.test/api/v1/staff/whatsapp-chats/%2B919800000401/messages/m%201/media',
    headers: { Authorization: 'Bearer t' },
  });
});

