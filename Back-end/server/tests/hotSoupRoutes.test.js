/**
 * /api/v1/staff/hot-soup — "My hot soup", the reason save, the heat board and
 * its trend, through the real app (sessions, CSRF, validation).
 *
 *   me      everyone sees only what THEY hold
 *   reason  the holder (or their head / an admin) saves why it is late and the
 *           next date — it pauses the ladder; anyone else gets 404, a bad code 400
 *   board   admin: everything, any team filter; a team head: their own team only
 *           (asking for another team still returns their own); plain staff 403;
 *           signed out 401
 *   admin   never holds soup (/me is empty, never a holder on the board); items
 *           nobody can hold are Unassigned, listed first, and "Assign to…" is
 *           admin-only, audited on the row and in the audit log
 */
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

jest.setTimeout(120000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const pushMock = {
  pushConfigured: () => false, publicKey: () => null, cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async () => 0, sendTest: async () => ({ sent: 0 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: StaffProblem } = await import('../models/StaffProblem.js');
const { default: FollowUpDelay } = await import('../models/FollowUpDelay.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { runSoupSweep } = await import('../services/hotSoup/sweep.js');
const { resetSoupSnapshot } = await import('../services/hotSoup/items.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const ENV = { HOTSOUP_MODE: 'shadow', STAFF_HOLIDAYS: '' };

const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}
let n = 0;
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, id: String(user._id), session: await signIn(email) };
};
/** A problem raised `days` ago (2 office days is its limit, so 5 days ago is long late). */
const problem = (by, days) => StaffProblem.collection.insertOne({
  title: `Problem of ${by.user.name}`, by: by.user._id, team: by.user.staff.team, status: 'open',
  createdAt: new Date(Date.now() - days * 24 * 3600 * 1000), updatedAt: new Date(),
});

describe('Hot soup routes', () => {
  beforeAll(async () => {
    await dbHandler.connect();
    await FollowUpDelay.init();
  });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(() => dbHandler.clearDatabase());

  let admin; let ops; let opsHead; let sales; let salesHead;
  beforeEach(async () => {
    resetSoupSnapshot(); // each test's data is new; the 1-minute page-view snapshot is not
    admin = await makeUser('Vyshnav', 'admin', undefined);
    ops = await makeUser('Ravi', 'staff', { team: 'operations', isHead: false, active: true });
    opsHead = await makeUser('Nevin', 'staff', { team: 'operations', isHead: true, active: true });
    sales = await makeUser('Akash', 'staff', { team: 'sales', isHead: false, active: true });
    salesHead = await makeUser('Bala', 'staff', { team: 'sales', isHead: true, active: true });
    await problem(ops, 6);
    await problem(sales, 6);
    await problem(sales, 0);
  });

  it('signed out → 401; everyone sees only what they hold', async () => {
    expect((await request(app).get(`${BASE}/staff/hot-soup/me`)).status).toBe(401);
    expect((await request(app).get(`${BASE}/staff/hot-soup/board`)).status).toBe(401);
    const mine = await sales.session.get('/staff/hot-soup/me');
    expect(mine.status).toBe(200);
    expect(mine.headers['cache-control']).toBe('private, no-store');
    expect(mine.body.items).toHaveLength(2);
    expect(mine.body.items.every((i) => i.owner.id === sales.id)).toBe(true);
    expect(mine.body.items[0]).toMatchObject({ heat: 'burning', late: true, hrefTeam: expect.stringMatching(/^\/team\/problems\//) });
    expect(mine.body.counts.burning).toBe(1);
    expect(mine.body.reasons.map((r) => r.code)).toContain('waiting_other_team');
    expect((await ops.session.get('/staff/hot-soup/me')).body.items).toHaveLength(1);
  });

  it('the holder saves a reason and next step from the list; others get 404', async () => {
    await runSoupSweep({ env: { ...ENV, FOLLOWUP_OFFICE_DAYS: '0-6', FOLLOWUP_OFFICE_START: '00:00', FOLLOWUP_OFFICE_END: '24:00' } });
    const late = (await sales.session.get('/staff/hot-soup/me')).body.items.find((i) => i.late);
    expect(late.delayId).toMatch(/^[a-f0-9]{24}$/);

    expect((await ops.session.post(`/staff/hot-soup/${late.delayId}/reason`, { code: 'waiting_customer' })).status).toBe(404);
    expect((await sales.session.post(`/staff/hot-soup/${late.delayId}/reason`, { code: 'nope' })).status).toBe(400);
    expect((await sales.session.post(`/staff/hot-soup/${late.delayId}/reason`, { code: 'other' })).status).toBe(400); // "other" needs a note

    const next = new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString();
    const saved = await sales.session.post(`/staff/hot-soup/${late.delayId}/reason`, { code: 'waiting_customer', note: 'Customer travelling, call Friday', nextAt: next });
    expect(saved.status).toBe(200);
    expect(saved.body.delay.reasons[0]).toMatchObject({ code: 'waiting_customer', control: 'outside', note: 'Customer travelling, call Friday' });
    expect(saved.body.delay.pausedUntil).toBeTruthy();
    const after = (await sales.session.get('/staff/hot-soup/me')).body.items.find((i) => i.delayId === late.delayId);
    expect(after.lastReason).toMatchObject({ code: 'waiting_customer' });
    // Their head may answer for them too.
    expect((await salesHead.session.post(`/staff/hot-soup/${late.delayId}/reason`, { code: 'needs_more_time' })).status).toBe(200);
    expect((await sales.session.post(`/staff/hot-soup/${new mongoose.Types.ObjectId()}/reason`, { code: 'needs_more_time' })).status).toBe(404);
  });

  it('board: admin sees all teams, a head only their own, plain staff 403', async () => {
    const all = await admin.session.get('/staff/hot-soup/board');
    expect(all.status).toBe(200);
    expect(all.body.scope).toEqual({ team: null, admin: true });
    expect(Object.keys(all.body.byTeam).sort()).toEqual(['operations', 'sales']);
    expect(all.body.totals).toMatchObject({ burning: 2, cool: 1 });
    expect(all.body.hottestHolders[0].counts.burning).toBe(1);
    expect((await admin.session.get('/staff/hot-soup/board?team=sales')).body.items).toHaveLength(2);

    const head = await opsHead.session.get('/staff/hot-soup/board?team=sales');
    expect(head.status).toBe(200);
    expect(head.body.scope.team).toBe('operations');
    expect(head.body.items.map((i) => i.owner.id)).toEqual([ops.id]);

    expect((await sales.session.get('/staff/hot-soup/board')).status).toBe(403);
    expect((await sales.session.get('/staff/hot-soup/trend')).status).toBe(403);
    expect((await admin.session.get('/staff/hot-soup/board?heat=lava')).status).toBe(400);
  });

  it('board pages hottest first with a cursor; trend counts late items per day', async () => {
    const one = await admin.session.get('/staff/hot-soup/board?limit=1');
    expect(one.body.items).toHaveLength(1);
    expect(one.body.items[0].heat).toBe('burning');
    const two = await admin.session.get(`/staff/hot-soup/board?limit=2&cursor=${one.body.nextCursor}`);
    expect(two.body.items).toHaveLength(2);
    expect(two.body.nextCursor).toBeNull();
    expect(new Set([...one.body.items, ...two.body.items].map((i) => i.key)).size).toBe(3);
    expect((await admin.session.get('/staff/hot-soup/board?cursor=zzz')).status).toBe(400);

    await runSoupSweep({ env: { ...ENV, FOLLOWUP_OFFICE_DAYS: '0-6', FOLLOWUP_OFFICE_START: '00:00', FOLLOWUP_OFFICE_END: '24:00' } });
    const t = await admin.session.get('/staff/hot-soup/trend?days=30');
    expect(t.status).toBe(200);
    expect(t.body.rows.reduce((s, r) => s + r.late, 0)).toBe(2);
    expect(t.body.rows[0]).toMatchObject({ subject: 'problem' });
    const headTrend = await opsHead.session.get('/staff/hot-soup/trend?days=7');
    expect(headTrend.body.team).toBe('operations');
    expect(headTrend.body.rows.reduce((s, r) => s + r.late, 0)).toBe(1);
  });

  it('views within a minute share one read; a saved reason still shows at once', async () => {
    const first = await sales.session.get('/staff/hot-soup/me');
    expect(first.body.items).toHaveLength(2);
    await problem(sales, 6); // raised after the snapshot was taken
    expect((await sales.session.get('/staff/hot-soup/me')).body.items).toHaveLength(2);
    // Reasons are read fresh on every view, snapshot or not.
    await runSoupSweep({ env: { ...ENV, FOLLOWUP_OFFICE_DAYS: '0-6', FOLLOWUP_OFFICE_START: '00:00', FOLLOWUP_OFFICE_END: '24:00' } });
    const late = (await sales.session.get('/staff/hot-soup/me')).body.items.find((i) => i.late);
    expect((await sales.session.post(`/staff/hot-soup/${late.delayId}/reason`, { code: 'needs_more_time' })).status).toBe(200);
    const again = (await sales.session.get('/staff/hot-soup/me')).body.items.find((i) => i.delayId === late.delayId);
    expect(again.lastReason).toMatchObject({ code: 'needs_more_time' });
    resetSoupSnapshot();
    expect((await sales.session.get('/staff/hot-soup/me')).body.items).toHaveLength(3);
  });

  // ── Admin oversight (owner rule 2026-12-03: admin is never a holder) ──────
  const adminRaised = (days = 6, team = 'hr') => StaffProblem.collection.insertOne({
    title: 'Raised by the admin', by: admin.user._id, team, status: 'open',
    createdAt: new Date(Date.now() - days * 24 * 3600 * 1000), updatedAt: new Date(),
  });

  it('an admin holds nothing: /me is empty, and an item they raised with nobody on its team is Unassigned', async () => {
    await adminRaised();
    resetSoupSnapshot();
    const me = await admin.session.get('/staff/hot-soup/me');
    expect(me.status).toBe(200);
    expect(me.body.items).toEqual([]);

    const board = await admin.session.get('/staff/hot-soup/board');
    expect(board.body.items.some((i) => i.owner.id === admin.id)).toBe(false);
    expect(board.body.hottestHolders.some((h) => h.id === admin.id)).toBe(false);
    expect(board.body.unassigned).toBe(1);
    expect(board.body.byTeam.unassigned).toMatchObject({ burning: 1 });
    expect(board.body.assignable.map((a) => a.id).sort()).toEqual([ops, opsHead, sales, salesHead].map((u) => u.id).sort());
    // Each row: heat, how late, the reason (none yet), and where it opens.
    expect(board.body.items[0]).toMatchObject({ heat: 'burning', late: true, lateMin: expect.any(Number), lastReason: null, hrefAdmin: expect.stringMatching(/^\/admin\//) });
    expect(board.body.items[0].lateMin).toBeGreaterThan(0);
    expect(board.body.items[0]).not.toHaveProperty('seed');

    const un = await admin.session.get('/staff/hot-soup/board?holder=unassigned');
    expect(un.body.items).toHaveLength(1);
    expect(un.body.items[0].owner).toEqual({ id: null, name: 'Unassigned', team: '', source: 'unassigned' });
    expect((await admin.session.get('/staff/hot-soup/board?team=unassigned')).body.items).toHaveLength(1);
    // A head never sees the assign list.
    expect((await opsHead.session.get('/staff/hot-soup/board')).body.assignable).toBeUndefined();
  });

  it('Assign to…: admin only, active staff only, audited; the assignee then holds it', async () => {
    await adminRaised();
    resetSoupSnapshot();
    const [item] = (await admin.session.get('/staff/hot-soup/board?holder=unassigned')).body.items;

    expect((await salesHead.session.post('/staff/hot-soup/assign', { key: item.key, user: sales.id })).status).toBe(403);
    expect((await sales.session.post('/staff/hot-soup/assign', { key: item.key, user: sales.id })).status).toBe(403);
    expect((await admin.session.post('/staff/hot-soup/assign', { key: item.key, user: admin.id })).status).toBe(400); // never an admin
    expect((await admin.session.post('/staff/hot-soup/assign', { key: item.key, user: 'nope' })).status).toBe(400);
    expect((await admin.session.post('/staff/hot-soup/assign', { key: 'problem:missing', user: ops.id })).status).toBe(404);
    // An item a named person holds is theirs, not the admin's to move.
    const named = (await admin.session.get(`/staff/hot-soup/board?person=${ops.id}`)).body.items[0];
    expect((await admin.session.post('/staff/hot-soup/assign', { key: named.key, user: sales.id })).status).toBe(409);
    expect(await FollowUpDelay.countDocuments({ 'assigned.user': { $exists: true } })).toBe(0);

    const res = await admin.session.post('/staff/hot-soup/assign', { key: item.key, user: ops.id });
    expect(res.status).toBe(200);
    expect(res.body.item.owner).toEqual({ id: ops.id, name: 'Ravi', team: 'operations', source: 'assigned' });

    const row = await FollowUpDelay.findOne({ key: item.key }).lean();
    expect(row.assigned).toMatchObject({ user: ops.user._id, name: 'Ravi', by: admin.user._id, byName: 'Vyshnav', at: expect.any(Date) });
    expect(row.assignments).toHaveLength(1);
    expect(row.assignments[0]).toMatchObject({ user: ops.user._id, fromName: 'Unassigned', by: admin.user._id });
    expect(row.owner).toMatchObject({ user: ops.user._id, source: 'assigned' });
    const audit = await AuditLog.findOne({ resource: 'HotSoupAssignment' }).lean();
    expect(audit).toMatchObject({ user: admin.user._id, action: 'UPDATE', resourceId: String(row._id) });
    expect(audit.details).toMatchObject({ key: item.key, to: { id: ops.id }, from: { source: 'unassigned' } });

    // The assignee holds it now; nothing is left unassigned.
    const mine = (await ops.session.get('/staff/hot-soup/me')).body.items;
    expect(mine.map((i) => i.key)).toContain(item.key);
    expect((await admin.session.get('/staff/hot-soup/board')).body.unassigned).toBe(0);
    // Reassigning to someone else is allowed and appends to the history.
    expect((await admin.session.post('/staff/hot-soup/assign', { key: item.key, user: sales.id })).status).toBe(200);
    expect((await FollowUpDelay.findOne({ key: item.key }).lean()).assignments.map((a) => a.fromName)).toEqual(['Unassigned', 'Ravi']);
    // The assignee leaves → the chain takes over again (hr has nobody: Unassigned).
    await User.updateOne({ _id: sales.user._id }, { $set: { 'staff.active': false } });
    resetSoupSnapshot();
    expect((await admin.session.get('/staff/hot-soup/board')).body.unassigned).toBe(1);
  });

  it('the oversight lists page with a cursor and are bounded', async () => {
    await adminRaised(6);
    await adminRaised(3);
    await adminRaised(1);
    resetSoupSnapshot();
    const one = await admin.session.get('/staff/hot-soup/board?holder=unassigned&limit=2');
    expect(one.body.items).toHaveLength(2);
    expect(one.body.nextCursor).toBeTruthy();
    const two = await admin.session.get(`/staff/hot-soup/board?holder=unassigned&limit=2&cursor=${one.body.nextCursor}`);
    expect(two.body.items).toHaveLength(1);
    expect(two.body.nextCursor).toBeNull();
    expect((await admin.session.get('/staff/hot-soup/board?limit=101')).status).toBe(400);
  });
});
