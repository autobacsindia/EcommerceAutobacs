/**
 * The GTM sales inbox (/api/v1/staff/sales-inbox), owner 2026-12-18. The rules under test:
 *   - one merged list, newest first, and paging through it shows every row exactly once
 *     (the merge crosses several pages of every source);
 *   - who sees what is unchanged: no access outside GTM; a number an executive cannot see
 *     on Website leads stays hidden here; an executive sees only their own calls;
 *   - "Mine" narrows every source; a search skips calls (they have no search) and says so;
 *   - a tampered or other-tab cursor is refused;
 *   - tab badges count only NEW untaken work, capped, and "all" never counts partners twice.
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: PhoneCall } = await import('../models/PhoneCall.js');
const { default: SalesRep } = await import('../models/SalesRep.js');
const svc = await import('../services/salesInboxService.js');
const { _resetStaffCache } = await import('../services/calls/callLogService.js');

const BASE = '/api/v1/staff/sales-inbox';
jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); _resetStaffCache?.(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function login(role, staff = null) {
  n += 1;
  const email = `inbox${n}@autobacs.test`;
  const password = 'SecurePass123!';
  const user = await User.create({
    name: `Person ${n}`, email, phone: `92000000${String(n).padStart(2, '0')}`, passwordHash: await bcrypt.hash(password, 4), role,
    ...(staff ? { staff: { active: true, ...staff } } : {}),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
  return { user, auth: { Authorization: `Bearer ${token}` } };
}
const GTM_HEAD = { team: 'sales', isHead: true };
const GTM_EXEC = { team: 'sales', isHead: false, subRole: 'executive' };

const T0 = Date.now() - 60 * 60 * 1000; // an hour ago
const t = (i) => new Date(T0 - i * 60 * 1000); // row i is i minutes older
const phone10 = (prefix, i) => `${prefix}${String(i).padStart(6, '0')}`;

/** Raw inserts: the tests need exact timestamps, which Mongoose timestamps would overwrite. */
async function seed({ leads = 0, metas = 0, chats = 0, calls = 0, agent = null, start = 0 } = {}) {
  let i = start;
  const L = []; const M = []; const W = []; const C = [];
  // Interleave the kinds so every page needs rows from every source.
  const order = [];
  for (let k = 0; k < Math.max(leads, metas, chats, calls); k += 1) {
    if (k < leads) order.push('lead');
    if (k < metas) order.push('meta');
    if (k < chats) order.push('chat');
    if (k < calls) order.push('call');
  }
  for (const kind of order) {
    i += 1;
    const at = t(i);
    if (kind === 'lead') {
      const p = phone10('9811', i);
      L.push({ name: `Lead ${i}`, phone: p, identityKey: `phone:${p}`, status: 'new', primarySource: 'cart_abandoned',
        sources: [{ type: 'cart_abandoned', at, snapshot: { total: 1000 + i } }], leadScore: 10, createdAt: at, updatedAt: at });
    } else if (kind === 'meta') {
      M.push({ sheetKey: `k${i}`, tab: 'jimny', leadDate: at, sortAt: at, name: `Meta ${i}`, phone: phone10('9822', i), phoneKey: phone10('9822', i), product: 'Jimny lift' });
    } else if (kind === 'chat') {
      W.push({ _id: `+91${phone10('9833', i)}`, contactName: `Chat ${i}`, lastMessageAt: at, lastInboundAt: at, hiddenAt: null,
        needsHuman: false, expiresAt: new Date(Date.now() + 86400000), messages: [{ dir: 'in', by: 'customer', text: `hello ${i}`, at }] });
    } else {
      C.push({ _id: `exotel:${i}`, provider: 'exotel', callId: String(i), status: 'answered', startedAt: at, durationSec: 65,
        callerPhone: phone10('9844', i), agent, callback: { needed: false } });
    }
  }
  if (L.length) await Lead.collection.insertMany(L);
  if (M.length) await MetaLead.collection.insertMany(M);
  if (W.length) await WhatsAppConversation.collection.insertMany(W);
  if (C.length) await PhoneCall.collection.insertMany(C);
  return i;
}

async function pageAll(auth, query = {}) {
  const rows = [];
  let cursor = null;
  for (let guard = 0; guard < 50; guard += 1) {
    const res = await request(app).get(BASE).query({ ...query, ...(cursor ? { cursor } : {}) }).set(auth);
    expect(res.status).toBe(200);
    rows.push(...res.body.rows);
    cursor = res.body.nextCursor;
    if (!cursor) return rows;
  }
  throw new Error('paging did not end');
}

describe('the merged list', () => {
  it('pages through every source newest first, every row exactly once', async () => {
    const { user, auth } = await login('staff', GTM_HEAD);
    // More than one source page each (leads 20, meta 25, chats 30, calls 30 per page).
    await seed({ leads: 45, metas: 30, chats: 35, calls: 12, agent: user._id });
    const rows = await pageAll(auth);
    expect(rows).toHaveLength(45 + 30 + 35 + 12);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    const times = rows.map((r) => new Date(r.at).getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(new Set(rows.map((r) => r.kind))).toEqual(new Set(['website', 'meta', 'whatsapp', 'call']));
  });

  it('each tab reads only its own source', async () => {
    const { user, auth } = await login('staff', GTM_HEAD);
    await seed({ leads: 3, metas: 4, chats: 5, calls: 2, agent: user._id });
    const kinds = async (tab) => [...new Set((await pageAll(auth, { tab })).map((r) => r.kind))];
    expect(await kinds('whatsapp')).toEqual(['whatsapp']);
    expect(await kinds('meta')).toEqual(['meta']);
    expect(await kinds('calls')).toEqual(['call']);
    expect(await kinds('website')).toEqual(['website']);
    expect((await pageAll(auth, { tab: 'meta' }))).toHaveLength(4);
  });

  it('on "All" one person shows once, with the other sources listed', async () => {
    const { user, auth } = await login('staff', GTM_HEAD);
    const p = '9876512345';
    await WhatsAppConversation.collection.insertOne({ _id: `+91${p}`, contactName: 'Ravi', lastMessageAt: t(1), hiddenAt: null, needsHuman: true,
      expiresAt: new Date(Date.now() + 86400000), messages: [{ dir: 'in', by: 'customer', text: 'price?', at: t(1) }] });
    await MetaLead.collection.insertOne({ sheetKey: 'x', tab: 'jimny', leadDate: t(2), sortAt: t(2), name: 'Ravi K', phone: `+91 ${p}`, phoneKey: p });
    await PhoneCall.collection.insertOne({ _id: 'exotel:z', provider: 'exotel', callId: 'z', status: 'missed', startedAt: t(3), callerPhone: p, agent: user._id, callback: { needed: true } });
    const res = await request(app).get(BASE).set(auth);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.rows[0]).toMatchObject({ kind: 'whatsapp', name: 'Ravi', waiting: true, status: 'needs_reply' });
    expect(res.body.rows[0].also.sort()).toEqual(['call', 'meta']);
  });
});

describe('who sees what (unchanged from the four screens)', () => {
  it('refuses anyone outside GTM', async () => {
    const { auth } = await login('staff', { team: 'accounts', isHead: false });
    expect((await request(app).get(BASE).set(auth)).status).toBe(403);
    expect((await request(app).get(`${BASE}/counts`).set(auth)).status).toBe(403);
  });

  it('an executive gets no number for a website lead that is not theirs, and only their own calls', async () => {
    const { user: other } = await login('staff', GTM_EXEC);
    const { user, auth } = await login('staff', GTM_EXEC);
    await seed({ leads: 2 });
    await seed({ calls: 2, agent: user._id, start: 10 });
    await seed({ calls: 3, agent: other._id, start: 20 });
    const rows = await pageAll(auth);
    expect(rows.filter((r) => r.kind === 'website').every((r) => r.phone === null)).toBe(true);
    expect(rows.filter((r) => r.kind === 'call')).toHaveLength(2);
    expect(rows.filter((r) => r.kind === 'call').every((r) => r.owner.mine)).toBe(true);
  });

  it('"Mine" narrows every source to the person', async () => {
    const { user, auth } = await login('staff', GTM_EXEC);
    const rep = await SalesRep.create({ name: user.name, user: user._id, active: true });
    await seed({ leads: 2, metas: 2, chats: 2 });
    await Lead.updateOne({ name: 'Lead 1' }, { $set: { assignedRep: rep._id, status: 'contacted' } });
    await MetaLead.updateOne({ name: 'Meta 2' }, { $set: { followingUpBy: user._id, followingUpName: user.name } });
    await WhatsAppConversation.updateOne({ contactName: 'Chat 3' }, { $set: { owner: user._id } });
    const rows = await pageAll(auth, { view: 'mine' });
    expect(rows.map((r) => r.name).sort()).toEqual(['Chat 3', 'Lead 1', 'Meta 2']);
    expect(rows.find((r) => r.name === 'Lead 1').status).toBe('follow_up');
  });

  it('a search finds across sources, and says calls were left out', async () => {
    const { user, auth } = await login('staff', GTM_HEAD);
    await seed({ leads: 3, chats: 3, calls: 3, agent: user._id });
    const res = await request(app).get(BASE).query({ q: 'Chat 2' }).set(auth);
    expect(res.body.rows.map((r) => r.name)).toEqual(['Chat 2']);
    expect(res.body.searchSkipsCalls).toBe(true);
  });
});

describe('cursors', () => {
  it('refuses a tampered cursor and one from another tab', async () => {
    const { user, auth } = await login('staff', GTM_HEAD);
    await seed({ chats: 35, agent: user._id });
    const first = await request(app).get(BASE).query({ tab: 'whatsapp' }).set(auth);
    expect(first.body.nextCursor).toBeTruthy();
    expect((await request(app).get(BASE).query({ tab: 'meta', cursor: first.body.nextCursor }).set(auth)).status).toBe(400);
    expect((await request(app).get(BASE).query({ cursor: 'not-a-cursor' }).set(auth)).status).toBe(400);
    const forged = svc.encodeInboxCursor('all', { whatsapp: { c: null, k: 5000, d: false } });
    expect((await request(app).get(BASE).query({ cursor: forged }).set(auth)).status).toBe(400);
  });
});

describe('tab badges', () => {
  it('count only new, untaken work, capped; "all" leaves partners out', async () => {
    const { user, auth } = await login('staff', GTM_HEAD);
    const old = new Date(Date.now() - 9 * 86400000);
    await seed({ leads: 3, metas: 2 });
    // Too old, or already taken: not "new".
    await Lead.collection.insertOne({ name: 'Old', phone: '9000000001', identityKey: 'phone:9000000001', status: 'new', primarySource: 'cart_abandoned',
      sources: [{ type: 'cart_abandoned', at: old }], createdAt: old, updatedAt: old });
    await Lead.updateOne({ name: 'Lead 1' }, { $set: { assignedRep: new mongoose.Types.ObjectId() } });
    await MetaLead.collection.insertOne({ sheetKey: 'old', tab: 'jimny', leadDate: old, sortAt: old, name: 'Old meta' });
    await MetaLead.updateOne({ name: 'Meta 2' }, { $set: { followingUpBy: user._id } });
    // One partner application.
    await Lead.collection.insertOne({ name: 'Garage', phone: '9000000002', identityKey: 'phone:9000000002', status: 'new', primarySource: 'partner_application',
      sources: [{ type: 'partner_application', at: new Date() }], createdAt: new Date(), updatedAt: new Date() });
    await WhatsAppConversation.collection.insertOne({ _id: '+919000000003', lastMessageAt: new Date(), hiddenAt: null, needsHuman: true, expiresAt: new Date(Date.now() + 86400000), messages: [] });
    await PhoneCall.collection.insertOne({ _id: 'exotel:cb', provider: 'exotel', callId: 'cb', status: 'missed', startedAt: new Date(), callerPhone: '9000000004', callback: { needed: true } });

    const res = await request(app).get(`${BASE}/counts`).set(auth);
    expect(res.status).toBe(200);
    // website: Lead 2, Lead 3 + the partner (a website lead too) = 3
    // reviews: no delivered orders here; never part of "all" (they are past customers, not leads)
    expect(res.body.tabs).toEqual({ website: 3, partners: 1, meta: 1, whatsapp: 1, calls: 1, reviews: 0, all: 6 });
    expect(res.headers['cache-control']).toBe('private, no-store');
  });
});

describe('row mapping', () => {
  it('maps each source to one row shape', () => {
    expect(svc.fromMeta({ id: 'm', name: '', product: 'Jimny lift', leadDate: '2026-12-18', followUpStatus: { status: 'converted', label: 'Converted' } }))
      .toMatchObject({ kind: 'meta', name: 'Meta lead', preview: 'Meta form · Jimny lift', status: 'won' });
    expect(svc.fromChat({ phone: '+919800000000', name: '', preview: { dir: 'out', text: 'Sent' }, lastMessageAt: new Date(), needsHuman: false }))
      .toMatchObject({ name: '+919800000000', preview: 'You: Sent', status: 'chat', waiting: false });
    expect(svc.fromCall({ id: 'c', phone: '+919800000001', status: 'missed', durationSec: 0, startedAt: new Date(), callback: { needed: true, doneAt: null } }))
      .toMatchObject({ preview: 'Missed call', status: 'call_back', waiting: true });
    expect(svc.fromLead({ id: 'l', name: 'A', status: 'qualified', source: 'payment_pending', detail: { total: 18490, orderNumber: 'AB-1', items: [{ name: 'Pioneer' }] }, lastUpdateAt: new Date() }, 'website'))
      .toMatchObject({ preview: 'Left at checkout · Pioneer · ₹18,490 · AB-1', status: 'follow_up' });
  });
});
