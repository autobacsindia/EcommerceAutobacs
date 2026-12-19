/**
 * Sign in with Apple (customer app) + "Delete my account" (App Store rules 4.8 and 5.1.1(v)).
 *
 * What must hold:
 *   Apple sign-in
 *   - a token is accepted only if Apple signed it, for OUR bundle id, from
 *     Apple's issuer, unexpired, and its nonce is SHA-256 of the nonce sent
 *   - only the customer app (X-Client: roavion) may use it
 *   - the Apple id (`sub`) is the key: a later sign-in without an email finds
 *     the same account; the first sign-in links by Apple's VERIFIED email
 *   - an account already linked to a different Apple id is never re-pointed
 *   - company username logins are refused
 *   Delete my account
 *   - only with confirm: "DELETE", only for the signed-in customer
 *   - the person is anonymised, every session ends at once, side data goes,
 *     their reels are taken down
 *   - orders are NEVER deleted or changed (financial records)
 *   - refused while an order is on its way or store credit remains; staff refused
 *   - repeating it (double tap, retry) deletes once
 *   - the same email / Apple id later gets a NEW account, never the deleted one
 *   - the Apple grant is revoked when keys are set; skipped (not failed) when not
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

delete process.env.APPLE_BUNDLE_IDS;
delete process.env.APPLE_TEAM_ID;
delete process.env.APPLE_KEY_ID;
delete process.env.APPLE_PRIVATE_KEY;

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const {
  overrideAppleSignIn, verifyAppleIdentityToken, revokeAppleGrant, cleanName, appleAudiences,
} = await import('../services/auth/appleSignIn.js');
const { deletedEmailFor, DELETED_NAME } = await import('../services/account/accountDeletionService.js');

const APP = { 'X-Client': 'roavion' };
const APPLE = '/api/v1/auth/apple/app';
const KID = 'test-kid-1';
const BUNDLE = 'com.roavion.shop';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };
const { privateKey: otherKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

const sha256Hex = (t) => crypto.createHash('sha256').update(t).digest('hex');
const newNonce = () => crypto.randomBytes(24).toString('base64url');

/** An identity token as Apple would issue it; `over` changes claims, `opts` the signing. */
function appleToken({ sub = 'apple-sub-1', email, emailVerified = true, nonce, over = {}, key = privateKey, kid = KID, expiresIn = 600 } = {}) {
  const claims = {
    iss: 'https://appleid.apple.com',
    aud: BUNDLE,
    sub,
    nonce: sha256Hex(nonce),
    ...(email ? { email, email_verified: emailVerified ? 'true' : 'false' } : {}),
    ...over,
  };
  return jwt.sign(claims, key, { algorithm: 'RS256', keyid: kid, expiresIn });
}

/** Sign in with Apple through the API. */
async function appleSignIn({ sub, email, emailVerified, fullName, headers = APP, tamper } = {}) {
  const nonce = newNonce();
  let identityToken = appleToken({ sub, email, emailVerified, nonce });
  let sentNonce = nonce;
  if (tamper === 'nonce') sentNonce = newNonce();
  if (tamper === 'token') identityToken = `${identityToken}x`;
  return request(server).post(APPLE).set(headers).send({ identityToken, nonce: sentNonce, fullName });
}

let restore;
let n = 0;
async function makeUser(extra = {}) {
  n += 1;
  const email = `c${n}@autobacs.test`;
  const user = await User.create({
    name: `Customer ${n}`, email, role: 'customer', phone: '9876543210',
    passwordHash: await bcrypt.hash('SecurePass123!', 4), ...extra,
  });
  return { user, email, id: String(user._id) };
}

beforeAll(async () => {
  await dbHandler.connect();
  await User.init();
  restore = overrideAppleSignIn({ fetchKeys: async () => [jwk] });
});
afterAll(async () => {
  restore?.();
  await new Promise((resolve) => { server.close(resolve); });
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
beforeEach(async () => {
  const cols = await mongoose.connection.db.collections();
  await Promise.all(cols.map((c) => c.deleteMany({})));
});

// ── the token check ─────────────────────────────────────────────────────────

describe('Apple identity token check', () => {
  test('a good token gives the Apple id, email and verified flag', async () => {
    const nonce = newNonce();
    const out = await verifyAppleIdentityToken(appleToken({ email: 'A@Relay.test', nonce }), nonce);
    expect(out).toEqual({ sub: 'apple-sub-1', email: 'a@relay.test', emailVerified: true });
  });

  test.each([
    ['another app (audience)', { over: { aud: 'com.someone.else' } }],
    ['another issuer', { over: { iss: 'https://evil.example' } }],
    ['expired', { expiresIn: -10 }],
    ['signed by someone else with Apple\'s kid', { key: otherKey }],
    ['a key Apple never published', { kid: 'unknown-kid' }],
  ])('refused: %s', async (_label, opts) => {
    const nonce = newNonce();
    await expect(verifyAppleIdentityToken(appleToken({ nonce, ...opts }), nonce)).rejects.toMatchObject({ status: 401, code: 'BAD_TOKEN' });
  });

  test('refused: the nonce does not match (a captured token cannot be replayed)', async () => {
    const token = appleToken({ nonce: newNonce() });
    await expect(verifyAppleIdentityToken(token, newNonce())).rejects.toMatchObject({ code: 'BAD_TOKEN' });
  });

  test('refused: an HS256 token or garbage', async () => {
    const nonce = newNonce();
    const hs = jwt.sign({ iss: 'https://appleid.apple.com', aud: BUNDLE, sub: 'x', nonce: sha256Hex(nonce) }, 'secret', { keyid: KID });
    await expect(verifyAppleIdentityToken(hs, nonce)).rejects.toMatchObject({ code: 'BAD_TOKEN' });
    await expect(verifyAppleIdentityToken('not-a-jwt', nonce)).rejects.toMatchObject({ code: 'BAD_TOKEN' });
    await expect(verifyAppleIdentityToken(appleToken({ nonce }), 'short')).rejects.toMatchObject({ code: 'BAD_TOKEN' });
  });

  test('Apple being down is a 503, not a refused token', async () => {
    const back = overrideAppleSignIn({ fetchKeys: async () => { throw new Error('down'); } });
    try {
      const nonce = newNonce();
      await expect(verifyAppleIdentityToken(appleToken({ nonce }), nonce)).rejects.toMatchObject({ status: 503 });
    } finally {
      back();
      overrideAppleSignIn({ fetchKeys: async () => [jwk] });
    }
  });

  test('audiences default to the customer app bundle id; APPLE_BUNDLE_IDS overrides', () => {
    expect(appleAudiences()).toEqual([BUNDLE]);
    process.env.APPLE_BUNDLE_IDS = 'a.b, c.d';
    expect(appleAudiences()).toEqual(['a.b', 'c.d']);
    delete process.env.APPLE_BUNDLE_IDS;
  });

  test('name from the first sign-in is cleaned', () => {
    expect(cleanName({ givenName: ' Asha ', familyName: 'Nair' })).toBe('Asha Nair');
    expect(cleanName(null)).toBe('');
    expect(cleanName({ givenName: 'x'.repeat(200) })).toHaveLength(80);
  });
});

// ── signing in ──────────────────────────────────────────────────────────────

describe('Sign in with Apple (customer app)', () => {
  test('a new Apple user gets a customer account and a session; the token works', async () => {
    const res = await appleSignIn({ email: 'new@privaterelay.appleid.com', fullName: { givenName: 'Asha', familyName: 'Nair' } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, tokenType: 'Bearer', accessToken: expect.any(String), refreshToken: expect.any(String) });
    const user = await User.findOne({ email: 'new@privaterelay.appleid.com' }).lean();
    expect(user).toMatchObject({ name: 'Asha Nair', role: 'customer', appleSub: 'apple-sub-1', isVerified: true });

    const me = await request(server).get('/api/v1/auth/me').set({ ...APP, Authorization: `Bearer ${res.body.accessToken}` });
    expect(me.status).toBe(200);
    expect(me.body.user.appleLinked).toBe(true);
  });

  test('a later sign-in with no email finds the same account by Apple id', async () => {
    await appleSignIn({ email: 'same@relay.test' });
    const again = await appleSignIn({});
    expect(again.status).toBe(200);
    expect(again.body.user.email).toBe('same@relay.test');
    expect(await User.countDocuments()).toBe(1);
  });

  test('the first sign-in links an existing account with the same verified email', async () => {
    const { id, email } = await makeUser();
    const res = await appleSignIn({ email });
    expect(res.status).toBe(200);
    expect(String(res.body.user.id)).toBe(id);
    expect((await User.findById(id).lean()).appleSub).toBe('apple-sub-1');
  });

  test('an unverified email or no email on first sign-in is refused, nothing created', async () => {
    expect((await appleSignIn({ email: 'x@relay.test', emailVerified: false })).body.code).toBe('NO_EMAIL');
    expect((await appleSignIn({ sub: 'other' })).body.code).toBe('NO_EMAIL');
    expect(await User.countDocuments()).toBe(0);
  });

  test('an account already linked to another Apple id is not re-pointed', async () => {
    const { email, id } = await makeUser({ appleSub: 'first-apple-id' });
    const res = await appleSignIn({ sub: 'second-apple-id', email });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_LINKED');
    expect((await User.findById(id).lean()).appleSub).toBe('first-apple-id');
  });

  test('company username logins are refused', async () => {
    const { email } = await makeUser({ companyAccount: true, username: 'ops1' });
    expect((await appleSignIn({ email })).status).toBe(403);
  });

  test('only the customer app may use it', async () => {
    expect((await appleSignIn({ email: 'a@relay.test', headers: {} })).status).toBe(400);
    expect((await appleSignIn({ email: 'a@relay.test', headers: { 'X-Client': 'autobacs-team' } })).status).toBe(400);
    expect(await User.countDocuments()).toBe(0);
  });

  test('a tampered token or wrong nonce is a 401', async () => {
    expect((await appleSignIn({ email: 'a@relay.test', tamper: 'token' })).status).toBe(401);
    expect((await appleSignIn({ email: 'a@relay.test', tamper: 'nonce' })).status).toBe(401);
  });
});

// ── deleting the account ────────────────────────────────────────────────────

/** A signed-in customer (via Apple) with some personal side data and one delivered order. */
async function customerWithData() {
  const res = await appleSignIn({ email: 'del@relay.test', fullName: { givenName: 'Del', familyName: 'Me' } });
  expect(res.status).toBe(200);
  const id = new mongoose.Types.ObjectId(String(res.body.user.id));
  await User.updateOne({ _id: id }, {
    $set: {
      phone: '9000000001', alternatePhone: '9000000002', karmaPoints: 120,
      addresses: [{ fullName: 'Del Me', phone: '9000000001', addressLine1: 'MG Road', city: 'Kochi', state: 'Kerala', postalCode: '682016' }],
    },
  });
  const db = mongoose.connection.db;
  const orderId = new mongoose.Types.ObjectId();
  await db.collection('orders').insertOne({
    _id: orderId, user: id, status: 'delivered', totalAmount: 4999,
    shippingAddress: { fullName: 'Del Me', phone: '9000000001', city: 'Kochi' },
  });
  await db.collection('carts').insertOne({ user: id, items: [] });
  await db.collection('apppushdevices').insertOne({ user: id, token: 'ExponentPushToken[x]' });
  await db.collection('reels').insertOne({ creator: id, status: 'approved' });
  await db.collection('reelsaves').insertOne({ user: id, reel: new mongoose.Types.ObjectId() });
  await db.collection('stocknotificationrequests').insertOne({ user: id, status: 'pending' });
  return { id, orderId, auth: { ...APP, Authorization: `Bearer ${res.body.accessToken}` }, tokens: res.body };
}

const del = (headers, body = { confirm: 'DELETE' }) => request(server).post('/api/v1/auth/me/delete').set(headers).send(body);

describe('Delete my account', () => {
  test('preview: can delete, shows the loyalty points that will be lost', async () => {
    const { auth } = await customerWithData();
    const res = await request(server).get('/api/v1/auth/me/deletion').set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ canDelete: true, blocker: null, loyaltyPointsLost: 120 });
  });

  test('needs sign-in and the explicit confirm word', async () => {
    const { auth, id } = await customerWithData();
    // No session at all: refused (CSRF answers first without a Bearer token), never a 200.
    expect([401, 403]).toContain((await del(APP)).status);
    expect([401, 403]).toContain((await del({ ...APP, Authorization: 'Bearer not-a-token' })).status);
    expect((await del(auth, {})).status).toBe(400);
    expect((await del(auth, { confirm: 'yes' })).body.code).toBe('CONFIRM_REQUIRED');
    expect((await User.findById(id).lean()).deletedAt).toBeUndefined();
  });

  test('anonymises the person, ends every session, removes side data, KEEPS the order untouched', async () => {
    const { auth, id, orderId, tokens } = await customerWithData();
    const orderBefore = await mongoose.connection.db.collection('orders').findOne({ _id: orderId });

    const res = await del(auth);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, appleRevoke: 'skipped' });

    const user = await User.findById(id).lean();
    expect(user).toMatchObject({ name: DELETED_NAME, email: deletedEmailFor(id), addresses: [], isVerified: false });
    expect(user.deletedAt).toBeInstanceOf(Date);
    for (const gone of ['phone', 'alternatePhone', 'appleSub']) expect(user[gone]).toBeUndefined();
    expect(user.refreshTokens).toEqual([]);

    // The order is exactly as it was (snapshot included) and still points at the row.
    const orderAfter = await mongoose.connection.db.collection('orders').findOne({ _id: orderId });
    expect(orderAfter).toEqual(orderBefore);
    expect(await Order.countDocuments({ user: id })).toBe(1);

    const db = mongoose.connection.db;
    expect(await db.collection('carts').countDocuments({ user: id })).toBe(0);
    expect(await db.collection('apppushdevices').countDocuments({ user: id })).toBe(0);
    expect(await db.collection('reelsaves').countDocuments({ user: id })).toBe(0);
    expect(await db.collection('stocknotificationrequests').countDocuments({ user: id })).toBe(0);
    expect((await db.collection('reels').findOne({ creator: id })).status).toBe('removed');

    // The old access token and refresh token are dead at once.
    expect((await request(server).get('/api/v1/auth/me').set(auth)).status).toBe(401);
    const refresh = await request(server).post('/api/v1/auth/refresh').set(APP).send({ refreshToken: tokens.refreshToken });
    expect(refresh.status).toBeGreaterThanOrEqual(400);
  });

  test('a double tap deletes once: the second call is refused (its session is already gone)', async () => {
    const { auth } = await customerWithData();
    const [a, b] = await Promise.all([del(auth), del(auth)]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(200);
    expect([401, 410]).toContain(statuses[1]);
    expect(await User.countDocuments({ deletedAt: { $exists: true } })).toBe(1);
  });

  test('the same Apple id / email later signs in to a NEW account, never the deleted one', async () => {
    const { auth, id } = await customerWithData();
    expect((await del(auth)).status).toBe(200);
    const again = await appleSignIn({ email: 'del@relay.test' });
    expect(again.status).toBe(200);
    expect(String(again.body.user.id)).not.toBe(String(id));
    expect(again.body.user.name).not.toBe(DELETED_NAME);
  });

  test('refused while an order is on its way; nothing changes', async () => {
    const { auth, id } = await customerWithData();
    await mongoose.connection.db.collection('orders').insertOne({ user: id, status: 'shipped' });
    const preview = await request(server).get('/api/v1/auth/me/deletion').set(auth);
    expect(preview.body).toMatchObject({ canDelete: false, blocker: { code: 'OPEN_ORDERS' } });
    const res = await del(auth);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('OPEN_ORDERS');
    const user = await User.findById(id).lean();
    expect(user.deletedAt).toBeUndefined();
    expect(user.email).toBe('del@relay.test');
    expect(await mongoose.connection.db.collection('carts').countDocuments({ user: id })).toBe(1);
  });

  test('refused while store credit remains (money we owe is never forfeited silently)', async () => {
    const { auth, id } = await customerWithData();
    await User.updateOne({ _id: id }, { $set: { 'wallet.balance': 250 } });
    const res = await del(auth);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'STORE_CREDIT', storeCredit: 250 });
  });

  test('staff cannot delete themselves here', async () => {
    const { auth, id } = await customerWithData();
    await User.updateOne({ _id: id }, { $set: { role: 'staff', staff: { team: 'sales', active: true } } });
    const res = await del(auth);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('STAFF_ACCOUNT');
  });
});

describe('revoking the Apple grant on deletion', () => {
  test('skipped (never failed) without keys or without a code', async () => {
    expect(await revokeAppleGrant('some-code')).toBe('skipped');
    process.env.APPLE_TEAM_ID = 'TEAM123';
    process.env.APPLE_KEY_ID = 'KEY123';
    process.env.APPLE_PRIVATE_KEY = 'x';
    try {
      expect(await revokeAppleGrant(undefined)).toBe('skipped');
    } finally {
      delete process.env.APPLE_TEAM_ID; delete process.env.APPLE_KEY_ID; delete process.env.APPLE_PRIVATE_KEY;
    }
  });

  test('with keys: swaps the code for a token, revokes it, signed as our team', async () => {
    const { privateKey: ecKey, publicKey: ecPub } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    process.env.APPLE_TEAM_ID = 'TEAM123';
    process.env.APPLE_KEY_ID = 'KEY123';
    process.env.APPLE_PRIVATE_KEY = ecKey.export({ format: 'pem', type: 'pkcs8' }).replace(/\n/g, '\\n');
    const calls = [];
    const back = overrideAppleSignIn({
      fetchKeys: async () => [jwk],
      fetch: async (url, init) => {
        const body = Object.fromEntries(new URLSearchParams(init.body.toString()));
        calls.push({ url, body });
        if (url.endsWith('/auth/token')) return { ok: true, json: async () => ({ refresh_token: 'rt-1' }) };
        return { ok: true, json: async () => ({}) };
      },
    });
    try {
      expect(await revokeAppleGrant('auth-code-1')).toBe('revoked');
      expect(calls.map((c) => c.url)).toEqual(['https://appleid.apple.com/auth/token', 'https://appleid.apple.com/auth/revoke']);
      expect(calls[1].body).toMatchObject({ token: 'rt-1', token_type_hint: 'refresh_token', client_id: BUNDLE });
      const secret = jwt.verify(calls[0].body.client_secret, ecPub, { algorithms: ['ES256'] });
      expect(secret).toMatchObject({ iss: 'TEAM123', sub: BUNDLE, aud: 'https://appleid.apple.com' });
    } finally {
      back();
      overrideAppleSignIn({ fetchKeys: async () => [jwk] });
      delete process.env.APPLE_TEAM_ID; delete process.env.APPLE_KEY_ID; delete process.env.APPLE_PRIVATE_KEY;
    }
  });

  test('Apple refusing the code is "failed", and deletion still goes ahead', async () => {
    const { privateKey: ecKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    process.env.APPLE_TEAM_ID = 'TEAM123';
    process.env.APPLE_KEY_ID = 'KEY123';
    process.env.APPLE_PRIVATE_KEY = ecKey.export({ format: 'pem', type: 'pkcs8' });
    const back = overrideAppleSignIn({ fetchKeys: async () => [jwk], fetch: async () => ({ ok: false, json: async () => ({ error: 'invalid_grant' }) }) });
    try {
      const { auth, id } = await customerWithData();
      const res = await del(auth, { confirm: 'DELETE', appleAuthorizationCode: 'expired' });
      expect(res.status).toBe(200);
      expect(res.body.appleRevoke).toBe('failed');
      expect((await User.findById(id).lean()).deletedAt).toBeInstanceOf(Date);
    } finally {
      back();
      overrideAppleSignIn({ fetchKeys: async () => [jwk] });
      delete process.env.APPLE_TEAM_ID; delete process.env.APPLE_KEY_ID; delete process.env.APPLE_PRIVATE_KEY;
    }
  });
});
