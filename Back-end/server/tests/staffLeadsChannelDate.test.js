/**
 * GTM leads sheet (/api/v1/staff/leads):
 *   - WhatsApp-only leads are kept off Website leads (owner, 2026-12-12), and the
 *     same rule holds for the hot-soup alerts;
 *   - the date filter works on India days, on the server, through cursor pages.
 */

import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: hotSoupRepository } = await import('../repositories/hotSoupRepository.js');
const { isWhatsAppOnlyLead } = await import('../config/leadConstants.js');

const BASE = '/api/v1';

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function gtm() {
  n += 1;
  const email = `g${n}@autobacs.test`;
  const password = 'SecurePass123!';
  await User.create({
    name: `Seller ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(password, 10), role: 'staff',
    staff: { active: true, isHead: false, team: 'sales', subRole: 'lead' },
  });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
  return { Authorization: `Bearer ${token}` };
}

let k = 0;
async function makeLead(name, types, createdAt = null) {
  k += 1;
  const phone = `98765${String(k).padStart(5, '0')}`;
  const lead = await Lead.create({
    name, phone, identityKey: `phone:${phone}`, primarySource: types[0], status: 'new', leadScore: 50 + k,
    sources: types.map((type) => ({ type, snapshot: {} })),
  });
  // createdAt is set by timestamps; put the test's moment in directly.
  if (createdAt) await Lead.collection.updateOne({ _id: lead._id }, { $set: { createdAt } });
  return lead;
}
const names = (res) => res.body.leads.map((l) => l.name).sort();

describe('?source= (the Follow-ups screen tabs)', () => {
  it('lists only leads with that signal, WhatsApp hand-overs included', async () => {
    await makeLead('Failed pay', ['payment_failed']);
    await makeLead('Cancelled pay', ['payment_cancelled']);
    await makeLead('Cart', ['cart_abandoned']);
    await makeLead('Plan my build', ['consultation']);
    await makeLead('AI hand-over', ['whatsapp_chat']);
    await makeLead('Chat and cart', ['whatsapp_chat', 'cart_abandoned']);
    const me = await gtm();
    const get = (qs) => request(app).get(`${BASE}/staff/leads?status=all&${qs}`).set(me);

    expect(names(await get('source=whatsapp_chat').expect(200))).toEqual(['AI hand-over', 'Chat and cart']);
    expect(names(await get('source=consultation').expect(200))).toEqual(['Plan my build']);
    expect(names(await get('source=payment_failed,payment_cancelled').expect(200))).toEqual(['Cancelled pay', 'Failed pay']);
    expect(names(await get('source=cart_abandoned').expect(200))).toEqual(['Cart', 'Chat and cart']);
    // A source wins over ?channel (it names its own channel).
    expect(names(await get('source=cart_abandoned&channel=whatsapp').expect(200))).toEqual(['Cart', 'Chat and cart']);
  });

  it('refuses an unknown source, or too many, with 400 (never "everything")', async () => {
    const me = await gtm();
    await request(app).get(`${BASE}/staff/leads?source=everything`).set(me).expect(400);
    await request(app).get(`${BASE}/staff/leads?source=payment_failed,nope`).set(me).expect(400);
    await request(app).get(`${BASE}/staff/leads?source=consultation,payment_failed,payment_pending,payment_cancelled,cart_abandoned`).set(me).expect(400);
  });

  it('pages by cursor through a source with no duplicates or gaps', async () => {
    for (let i = 0; i < 25; i += 1) await makeLead(`Cart ${i}`, ['cart_abandoned']);
    for (let i = 0; i < 10; i += 1) await makeLead(`Other ${i}`, ['consultation']);
    const me = await gtm();
    const first = await request(app).get(`${BASE}/staff/leads?status=all&source=cart_abandoned`).set(me).expect(200);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await request(app).get(`${BASE}/staff/leads?status=all&source=cart_abandoned&cursor=${encodeURIComponent(first.body.nextCursor)}`).set(me).expect(200);
    const all = [...names(first), ...names(second)];
    expect(new Set(all).size).toBe(25);
    expect(all.every((x) => x.startsWith('Cart '))).toBe(true);
  });
});

describe('WhatsApp leads are not Website leads', () => {
  it('Website leads shows only leads with a website signal; ?channel=whatsapp shows the WhatsApp-only ones', async () => {
    await makeLead('Web only', ['payment_failed']);
    await makeLead('WhatsApp only', ['whatsapp_chat']);
    // Wrote on WhatsApp AND left a cart: the cart is a website signal, so it stays on Website leads.
    await makeLead('Both', ['whatsapp_chat', 'cart_abandoned']);
    const me = await gtm();

    const web = await request(app).get(`${BASE}/staff/leads?status=all`).set(me).expect(200);
    expect(names(web)).toEqual(['Both', 'Web only']);

    const wa = await request(app).get(`${BASE}/staff/leads?status=all&channel=whatsapp`).set(me).expect(200);
    expect(names(wa)).toEqual(['WhatsApp only']);

    // An unknown channel is the default (Website), never "everything".
    const junk = await request(app).get(`${BASE}/staff/leads?status=all&channel=everything`).set(me).expect(200);
    expect(names(junk)).toEqual(['Both', 'Web only']);
  });

  it('the rule holds with search and on every cursor page', async () => {
    for (let i = 0; i < 25; i += 1) await makeLead(`Web ${i}`, ['consultation']);
    for (let i = 0; i < 25; i += 1) await makeLead(`Chat ${i}`, ['whatsapp_chat']);
    const me = await gtm();
    const seen = [];
    let cursor = '';
    for (let page = 0; page < 10; page += 1) {
      const res = await request(app).get(`${BASE}/staff/leads?status=all${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`).set(me).expect(200);
      seen.push(...res.body.leads.map((l) => l.name));
      if (!res.body.nextCursor) break;
      cursor = res.body.nextCursor;
    }
    expect(seen).toHaveLength(25);
    expect(seen.every((x) => x.startsWith('Web '))).toBe(true);

    const search = await request(app).get(`${BASE}/staff/leads?status=all&q=Chat`).set(me).expect(200);
    expect(search.body.leads).toHaveLength(0);
  });

  it('hot-soup "Website lead" alerts skip WhatsApp-only leads', async () => {
    const since = new Date(Date.now() - 60_000);
    await makeLead('Web only', ['payment_failed']);
    await makeLead('WhatsApp only', ['whatsapp_chat']);
    await makeLead('Both', ['whatsapp_chat', 'consultation']);
    const rows = await hotSoupRepository.leads(null, 50, since);
    expect(rows.map((r) => r.name).sort()).toEqual(['Both', 'Web only']);
  });

  it('isWhatsAppOnlyLead agrees with the query', () => {
    expect(isWhatsAppOnlyLead({ sources: [{ type: 'whatsapp_chat' }] })).toBe(true);
    expect(isWhatsAppOnlyLead({ sources: [{ type: 'whatsapp_chat' }, { type: 'consultation' }] })).toBe(false);
    expect(isWhatsAppOnlyLead({ sources: [] })).toBe(false);
    expect(isWhatsAppOnlyLead({})).toBe(false);
  });
});

describe('date filter (India days)', () => {
  // 6 Dec 2026 00:00 IST = 5 Dec 18:30 UTC; 23:59 IST = 6 Dec 18:29 UTC.
  const at = (iso) => new Date(iso);

  it('6 Dec keeps 00:00 and 23:59 IST and drops 5 Dec 23:59 IST and 7 Dec 00:00 IST', async () => {
    await makeLead('5 Dec 23:59', ['consultation'], at('2026-12-05T18:29:00.000Z'));
    await makeLead('6 Dec 00:00', ['consultation'], at('2026-12-05T18:30:00.000Z'));
    await makeLead('6 Dec 23:59', ['consultation'], at('2026-12-06T18:29:59.999Z'));
    await makeLead('7 Dec 00:00', ['consultation'], at('2026-12-06T18:30:00.000Z'));
    const me = await gtm();
    const res = await request(app).get(`${BASE}/staff/leads?status=all&from=2026-12-06&to=2026-12-06`).set(me).expect(200);
    expect(names(res)).toEqual(['6 Dec 00:00', '6 Dec 23:59']);
  });

  it('a range includes both end days; one end alone is open-ended', async () => {
    await makeLead('4 Dec', ['consultation'], at('2026-12-04T06:00:00.000Z'));
    await makeLead('5 Dec', ['consultation'], at('2026-12-05T06:00:00.000Z'));
    await makeLead('6 Dec', ['consultation'], at('2026-12-06T06:00:00.000Z'));
    const me = await gtm();
    expect(names(await request(app).get(`${BASE}/staff/leads?status=all&from=2026-12-05&to=2026-12-06`).set(me).expect(200)))
      .toEqual(['5 Dec', '6 Dec']);
    expect(names(await request(app).get(`${BASE}/staff/leads?status=all&from=2026-12-05`).set(me).expect(200)))
      .toEqual(['5 Dec', '6 Dec']);
    expect(names(await request(app).get(`${BASE}/staff/leads?status=all&to=2026-12-04`).set(me).expect(200)))
      .toEqual(['4 Dec']);
  });

  it('pages the filtered day with the cursor (server-side, never one page filtered in the browser)', async () => {
    for (let i = 0; i < 23; i += 1) await makeLead(`Day ${i}`, ['consultation'], at(`2026-12-06T0${i % 9}:00:00.000Z`));
    for (let i = 0; i < 10; i += 1) await makeLead(`Other ${i}`, ['consultation'], at('2026-12-08T06:00:00.000Z'));
    const me = await gtm();
    const seen = [];
    let cursor = '';
    for (let page = 0; page < 10; page += 1) {
      const res = await request(app)
        .get(`${BASE}/staff/leads?status=all&sort=newest&from=2026-12-06&to=2026-12-06${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
        .set(me).expect(200);
      seen.push(...res.body.leads.map((l) => l.name));
      if (!res.body.nextCursor) break;
      cursor = res.body.nextCursor;
    }
    expect(seen).toHaveLength(23);
    expect(new Set(seen).size).toBe(23);
    expect(seen.every((x) => x.startsWith('Day '))).toBe(true);
  });

  it('the date and the channel filters combine', async () => {
    await makeLead('Web 6 Dec', ['consultation'], at('2026-12-06T06:00:00.000Z'));
    await makeLead('Chat 6 Dec', ['whatsapp_chat'], at('2026-12-06T06:00:00.000Z'));
    const me = await gtm();
    expect(names(await request(app).get(`${BASE}/staff/leads?status=all&from=2026-12-06&to=2026-12-06`).set(me).expect(200)))
      .toEqual(['Web 6 Dec']);
    expect(names(await request(app).get(`${BASE}/staff/leads?status=all&channel=whatsapp&from=2026-12-06&to=2026-12-06`).set(me).expect(200)))
      .toEqual(['Chat 6 Dec']);
  });

  it('refuses a bad date, a reversed range and a range over a year with 400', async () => {
    const me = await gtm();
    await request(app).get(`${BASE}/staff/leads?from=2026-02-31`).set(me).expect(400);
    await request(app).get(`${BASE}/staff/leads?from=yesterday`).set(me).expect(400);
    await request(app).get(`${BASE}/staff/leads?from=2026-12-07&to=2026-12-06`).set(me).expect(400);
    await request(app).get(`${BASE}/staff/leads?from=2024-01-01&to=2026-12-06`).set(me).expect(400);
  });
});
