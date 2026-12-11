/**
 * Autobacs Partner phone notifications (services/supplierPortal/push.js).
 *
 * What must hold:
 *   - PUT/DELETE /partner/me/push-token need a signed-in supplier (401 otherwise)
 *   - a token is validated; registering is idempotent; a phone signing in as
 *     another supplier MOVES to them; a supplier keeps at most N phones
 *   - removing a token you don't own is a no-op
 *   - sweep: first look seeds (pushes nothing); then each new feed item is pushed
 *     ONCE, even with two sweeps racing; old news is never pushed; many items
 *     collapse into one summary; Expo "DeviceNotRegistered" removes the phone;
 *     stale phones are removed; a deleted account's phones are removed
 *   - push data carries only kind + target (no internal fields)
 *   - a phone's muted kinds (app Settings) are validated, replaced on every
 *     registration, and skipped for that phone only
 */
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const emailMock = { sendEmail: async () => ({ success: true }), getStatus: () => ({ enabled: true }) };
jest.unstable_mockModule('../services/emailHandler.js', () => ({ default: emailMock }));

const request = (await import('supertest')).default;
const { app } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: SupplierListing } = await import('../models/SupplierListing.js');
const { default: SupplierPushDevice } = await import('../models/SupplierPushDevice.js');
const { default: SupplierPushState } = await import('../models/SupplierPushState.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const push = await import('../services/supplierPortal/push.js');

const P = '/api/v1/partner';
const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(Date.now() - days * DAY);
const tok = (s) => `ExponentPushToken[${s.padEnd(12, 'x')}]`;

let seq = 0;
async function makeSupplier(over = {}) {
  seq += 1;
  const email = `p${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), reviewedAt: ago(40), ...over,
  });
  const bearer = `Bearer ${signSupplierToken(account)}`;
  return {
    account,
    put: (body) => request(app).put(`${P}/me/push-token`).set('Authorization', bearer).send(body),
    del: (body) => request(app).delete(`${P}/me/push-token`).set('Authorization', bearer).send(body),
  };
}
const listing = (account, over) => SupplierListing.create({
  supplierAccount: account._id, title: 'Brake pads', costPaise: 100000, gstPct: 18, availability: 'in', ...over,
});
/** A fake Expo: records every message, answers ok (or "gone" for listed tokens). */
function fakeSend(goneTokens = []) {
  const sent = [];
  const send = async (msgs) => {
    sent.push(...msgs);
    return msgs.map((m) => (goneTokens.includes(m.to) ? { ok: false, gone: true } : { ok: true }));
  };
  return { sent, send };
}
const quiet = { error: () => {} };

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('PUT/DELETE /partner/me/push-token', () => {
  test('needs a signed-in supplier', async () => {
    // With a valid CSRF token (as the app sends), so the 401 comes from the sign-in check itself.
    const agent = request.agent(app);
    const csrf = (await agent.get('/api/v1/csrf-token')).body.csrfToken;
    const put = await agent.put(`${P}/me/push-token`).set('X-XSRF-TOKEN', csrf).send({ token: tok('a'), platform: 'ios' });
    expect(put.status).toBe(401);
    const del = await agent.delete(`${P}/me/push-token`).set('X-XSRF-TOKEN', csrf).send({ token: tok('a') });
    expect(del.status).toBe(401);
  });

  test('rejects a bad token, a bad platform and unknown fields', async () => {
    const me = await makeSupplier();
    expect((await me.put({ token: 'nope', platform: 'ios' })).status).toBe(400);
    expect((await me.put({ token: tok('a'), platform: 'windows' })).status).toBe(400);
    expect((await me.put({ token: tok('a'), platform: 'ios', account: 'x' })).status).toBe(400);
    expect(await SupplierPushDevice.countDocuments()).toBe(0);
  });

  test('works for a supplier still waiting for review', async () => {
    const me = await makeSupplier({ status: 'in_review' });
    expect((await me.put({ token: tok('w'), platform: 'android' })).status).toBe(200);
  });

  test('is idempotent, and a phone that signs in as another supplier moves to them', async () => {
    const a = await makeSupplier();
    const b = await makeSupplier();
    expect((await a.put({ token: tok('one'), platform: 'ios' })).body).toMatchObject({ registered: true });
    await a.put({ token: tok('one'), platform: 'ios' });
    expect(await SupplierPushDevice.countDocuments()).toBe(1);
    await b.put({ token: tok('one'), platform: 'ios' });
    const rows = await SupplierPushDevice.find().lean();
    expect(rows).toHaveLength(1);
    expect(String(rows[0].account)).toBe(String(b.account._id));
  });

  test(`keeps only the newest ${push.MAX_DEVICES_PER_ACCOUNT} phones`, async () => {
    const me = await makeSupplier();
    for (let i = 0; i < push.MAX_DEVICES_PER_ACCOUNT + 2; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await me.put({ token: tok(`d${i}`), platform: 'android' });
    }
    expect(await SupplierPushDevice.countDocuments({ account: me.account._id })).toBe(push.MAX_DEVICES_PER_ACCOUNT);
  });

  test("sign-out removes only this supplier's phone", async () => {
    const a = await makeSupplier();
    const b = await makeSupplier();
    await a.put({ token: tok('a'), platform: 'ios' });
    // b cannot remove a's phone.
    expect((await b.del({ token: tok('a') })).status).toBe(200);
    expect(await SupplierPushDevice.countDocuments()).toBe(1);
    expect((await a.del({ token: tok('a') })).body).toMatchObject({ registered: false });
    expect(await SupplierPushDevice.countDocuments()).toBe(0);
    expect((await a.del({})).status).toBe(400);
  });
});

describe('muted kinds (app Settings → Notifications)', () => {
  test('saves a valid list, replaces it on the next registration, rejects junk', async () => {
    const me = await makeSupplier();
    expect((await me.put({ token: tok('m1'), platform: 'android', muted: ['stock', 'payment', 'stock'] })).status).toBe(200);
    expect((await SupplierPushDevice.findOne({ token: tok('m1') }).lean()).muted).toEqual(['stock', 'payment']);
    // Omitted = nothing muted (an older app, or everything turned back on).
    await me.put({ token: tok('m1'), platform: 'android' });
    expect((await SupplierPushDevice.findOne({ token: tok('m1') }).lean()).muted).toEqual([]);
    for (const muted of ['stock', ['orders'], [1], Array(9).fill('stock'), { a: 1 }]) {
      // eslint-disable-next-line no-await-in-loop
      const r = await me.put({ token: tok('m1'), platform: 'android', muted });
      expect(r.status).toBe(400);
    }
  });

  test('a muted kind is skipped for that phone only; the item is still claimed once', async () => {
    const me = await makeSupplier();
    await SupplierPushDevice.create({ account: me.account._id, token: tok('quiet'), platform: 'android', muted: ['listing'] });
    await SupplierPushDevice.create({ account: me.account._id, token: tok('loud'), platform: 'android' });
    await push.sweep({ send: fakeSend().send, log: quiet }); // seed
    await listing(me.account, { status: 'live', reviewedAt: new Date() });
    const x = fakeSend();
    await push.sweep({ send: x.send, log: quiet });
    await push.sweep({ send: x.send, log: quiet });
    expect(x.sent.map((m) => m.to)).toEqual([tok('loud')]);
  });

  test('every phone muted for that kind → nothing sent, and it is not sent later either', async () => {
    const me = await makeSupplier();
    await SupplierPushDevice.create({ account: me.account._id, token: tok('quiet'), platform: 'ios', muted: ['listing'] });
    await push.sweep({ send: fakeSend().send, log: quiet });
    await listing(me.account, { status: 'live', reviewedAt: new Date() });
    const x = fakeSend();
    expect(await push.sweep({ send: x.send, log: quiet })).toMatchObject({ sent: 0 });
    await SupplierPushDevice.updateOne({ token: tok('quiet') }, { $set: { muted: [] } });
    await push.sweep({ send: x.send, log: quiet });
    expect(x.sent).toHaveLength(0);
  });
});

describe('push sweep', () => {
  async function withPhone(token = tok('phone')) {
    const me = await makeSupplier();
    await SupplierPushDevice.create({ account: me.account._id, token, platform: 'ios' });
    return me;
  }

  test('first look seeds and pushes nothing; a new item is pushed once', async () => {
    const me = await withPhone();
    await listing(me.account, { status: 'live', reviewedAt: ago(2) });
    const x = fakeSend();
    expect(await push.sweep({ send: x.send, log: quiet })).toMatchObject({ accounts: 1, seeded: 1, sent: 0 });
    expect(x.sent).toHaveLength(0);

    await listing(me.account, { status: 'changes_requested', reviewedAt: new Date(), reviewNote: 'Add a box photo' });
    await push.sweep({ send: x.send, log: quiet });
    await push.sweep({ send: x.send, log: quiet });
    expect(x.sent).toHaveLength(1);
    expect(x.sent[0]).toMatchObject({ to: tok('phone'), title: 'Product needs a fix', badge: 2 });
    expect(x.sent[0].data).toEqual({ type: 'partner', kind: 'listing', target: { type: 'listing', id: expect.any(String) } });
  });

  test('two sweeps racing send each update once', async () => {
    const me = await withPhone();
    await push.sweep({ send: fakeSend().send, log: quiet }); // seed (empty feed)
    await listing(me.account, { status: 'live', reviewedAt: new Date() });
    const x = fakeSend();
    await Promise.all([push.sweep({ send: x.send, log: quiet }), push.sweep({ send: x.send, log: quiet })]);
    expect(x.sent).toHaveLength(1);
  });

  test('old news is recorded but never pushed', async () => {
    const me = await withPhone();
    await push.sweep({ send: fakeSend().send, log: quiet });
    await listing(me.account, { status: 'live', reviewedAt: new Date(Date.now() - push.FRESH_MS - DAY) });
    const x = fakeSend();
    await push.sweep({ send: x.send, log: quiet });
    expect(x.sent).toHaveLength(0);
    const state = await SupplierPushState.findOne({ account: me.account._id }).lean();
    expect(state.sentIds).toHaveLength(1);
  });

  test(`more than ${push.MAX_PER_SWEEP} new items collapse into one summary`, async () => {
    const me = await withPhone();
    await push.sweep({ send: fakeSend().send, log: quiet });
    for (let i = 0; i <= push.MAX_PER_SWEEP; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await listing(me.account, { status: 'live', reviewedAt: new Date(Date.now() - i * 1000) });
    }
    const x = fakeSend();
    await push.sweep({ send: x.send, log: quiet });
    expect(x.sent).toHaveLength(1);
    expect(x.sent[0]).toMatchObject({ body: `You have ${push.MAX_PER_SWEEP + 1} new updates.`, badge: push.MAX_PER_SWEEP + 1 });
    expect(x.sent[0].data.target).toEqual({ type: 'updates' });
  });

  test('Expo "DeviceNotRegistered" removes that phone', async () => {
    const me = await withPhone(tok('dead'));
    await push.sweep({ send: fakeSend().send, log: quiet });
    await listing(me.account, { status: 'live', reviewedAt: new Date() });
    await push.sweep({ send: fakeSend([tok('dead')]).send, log: quiet });
    expect(await SupplierPushDevice.countDocuments()).toBe(0);
  });

  test('removes stale phones and phones of a deleted account', async () => {
    const me = await withPhone(tok('old'));
    await SupplierPushDevice.collection.updateOne({ token: tok('old') }, { $set: { updatedAt: ago(push.STALE_DAYS + 1) } });
    const gone = await withPhone(tok('gone'));
    await SupplierAccount.deleteOne({ _id: gone.account._id });
    const r = await push.sweep({ send: fakeSend().send, log: quiet });
    expect(r.staleRemoved).toBe(1);
    expect(await SupplierPushDevice.countDocuments()).toBe(0);
    expect(me).toBeTruthy();
  });

  test("one supplier's failure does not stop the others", async () => {
    const a = await withPhone(tok('a'));
    const b = await withPhone(tok('b'));
    const feed = async (ref) => {
      if (String(ref._id) === String(a.account._id)) throw new Error('boom');
      return { notifications: [], unread: 0, seenAt: null };
    };
    const r = await push.sweep({ send: fakeSend().send, feed, log: quiet });
    expect(r).toMatchObject({ accounts: 2, failed: 1, seeded: 1 });
    expect(await SupplierPushState.countDocuments({ account: b.account._id })).toBe(1);
  });
});

describe('scripts/create-partner-push-indexes.js', () => {
  test('dry run builds nothing; --apply builds each index once', async () => {
    const { buildIndexes, INDEXES } = await import('../scripts/create-partner-push-indexes.js');
    await SupplierPushDevice.collection.dropIndexes().catch(() => {});
    await SupplierPushState.collection.dropIndexes().catch(() => {});
    const log = () => {};
    const dry = await buildIndexes({ apply: false, log });
    expect(dry.every(([, s]) => s === 'would build' || s === 'already there')).toBe(true);
    const built = await buildIndexes({ apply: true, log });
    expect(built.filter(([, s]) => s === 'built').length + built.filter(([, s]) => s === 'already there').length).toBe(INDEXES.length);
    const again = await buildIndexes({ apply: true, log });
    expect(again.every(([, s]) => s === 'already there')).toBe(true);
  });
});
