/**
 * Business (B2B) / personal (B2C) ACCOUNTS over HTTP — owner, 2026-11-30.
 *
 *   - sign-up asks the question; a business sign-up needs a check-digit-valid GSTIN
 *     and a bad one leaves no account behind; an older client (no answer) is
 *     "ask later";
 *   - /auth/me reports the type;
 *   - the customer: answers once, may go personal → business, may NOT go back;
 *   - the checkout quote ignores a tampered browser type;
 *   - the accounts screen: accounts + admin only (other staff and customers 403),
 *     search, cursor pagination boundaries, switch + edit with a reason, every
 *     change recorded (who, when, old → new) on the user AND in AuditLog, and a
 *     stale screen gets 409.
 */
import { jest } from '@jest/globals';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import * as dbHandler from './db-handler.js';

const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: Product } = await import('../models/Product.js');
const { default: Coupon } = await import('../models/Coupon.js');
const { default: AuditLog } = await import('../models/AuditLog.js');

jest.setTimeout(120000);

const BASE = '/api/v1';
const GSTIN = '27AAPFU0939F1ZV';
const BAD_CHECKSUM = '27AAPFU0939F1ZW';
const COMPANY = { legalName: 'ABC Motors Pvt Ltd', tradeName: 'ABC Auto', gstin: GSTIN };

const TEST_PASSWORD = 'SecurePass123!'; // fake, test-only

// The audit row is written fire-and-forget (auditing must never block the
// request), so on a busy CI runner it can land just after the response.
// Wait briefly for it instead of reading once.
async function auditRows(resourceId, want = 1, timeoutMs = 5000) {
  const filter = { resource: 'User', resourceId: String(resourceId) };
  const until = Date.now() + timeoutMs;
  let rows = await AuditLog.find(filter).lean();
  while (rows.length < want && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 50));
    rows = await AuditLog.find(filter).lean();
  }
  return rows;
}
let seq = 0;
async function signIn(role, extra = {}) {
  seq += 1;
  const email = `ct${role}${seq}@example.com`;
  const password = 'SecurePass123!';
  const user = await User.create({
    name: `${role} person`, email, passwordHash: await bcrypt.hash(password, 10), role, isVerified: true, ...extra,
  });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  const token = cookie ? cookie.split(';')[0].slice('accessToken='.length) : res.body.accessToken;
  return { user, token };
}
const staff = (team, extra = {}) => signIn('staff', { staff: { team, active: true }, ...extra });
const auth = (r, token) => r.set('Authorization', `Bearer ${token}`);
const register = (body) => request(app).post(`${BASE}/auth/register`).send({
  name: 'New Buyer', email: `reg${++seq}@example.com`, password: TEST_PASSWORD, ...body,
});

beforeAll(async () => { await dbHandler.connect(); }, 120000);
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('sign-up: business or personal?', () => {
  it('personal sign-up → personal account, history row "signup"', async () => {
    const res = await register({ accountType: 'personal' }).expect(201);
    expect(res.body.user).toMatchObject({ accountType: 'individual', accountTypePending: false, business: null });
    const u = await User.findById(res.body.user.id).lean();
    expect(u.buyerType).toBe('individual');
    expect(u.buyerTypeChanges).toEqual([expect.objectContaining({ source: 'signup', to: 'individual' })]);
  });

  it('business sign-up stores the company details, GSTIN normalised, state from the GSTIN', async () => {
    const res = await register({
      accountType: 'business',
      business: { ...COMPANY, gstin: ' 27aapfu0939f1zv ' },
    }).expect(201);
    expect(res.body.user.accountType).toBe('enterprise');
    const u = await User.findById(res.body.user.id).lean();
    expect(u.businessProfile).toMatchObject({ legalName: 'ABC Motors Pvt Ltd', tradeName: 'ABC Auto', gstin: GSTIN, stateCode: '27' });
    expect(u.buyerTypeChanges[0]).toMatchObject({ source: 'signup', to: 'enterprise', after: { gstin: GSTIN } });
  });

  it.each([
    ['a GSTIN with a bad check digit', { ...COMPANY, gstin: BAD_CHECKSUM }, /check-digit/],
    ['a 14-character GSTIN', { ...COMPANY, gstin: GSTIN.slice(0, 14) }, /15 characters/],
    ['no company name', { gstin: GSTIN }, /company name/],
    ['no GSTIN', { legalName: 'X Ltd' }, /15-character GSTIN/],
  ])('business sign-up with %s → 400 and NO account is created', async (_label, business, message) => {
    const email = `nope${++seq}@example.com`;
    const res = await register({ email, accountType: 'business', business }).expect(400);
    expect(res.body.message).toMatch(message);
    expect(await User.countDocuments({ email })).toBe(0);
  });

  it('an older client that does not ask (no accountType) → personal, flagged "ask later"', async () => {
    const res = await register({}).expect(201);
    expect(res.body.user).toMatchObject({ accountType: 'individual', accountTypePending: true });
  });

  it('a Google/Facebook account (flagged "ask later") is told so on email login too', async () => {
    seq += 1;
    const email = `social${seq}@example.com`;
    await User.create({
      name: 'Social', email, passwordHash: await bcrypt.hash('SecurePass123!', 10), role: 'customer', isVerified: true, buyerTypePending: true,
    });
    const res = await request(app).post(`${BASE}/auth/login`).send({ email, password: 'SecurePass123!' }).expect(200);
    expect(res.body.user).toMatchObject({ accountType: 'individual', accountTypePending: true, business: null });
  });

  it('an unknown answer is refused', async () => {
    await register({ accountType: 'wholesale' }).expect(400);
  });
});

describe('the customer’s own type', () => {
  const putType = (token, body) => auth(request(app).put(`${BASE}/profile/account-type`), token).send(body);

  it('a Google sign-up answers once; /auth/me stops asking', async () => {
    const { token } = await signIn('customer', { buyerTypePending: true });
    expect((await auth(request(app).get(`${BASE}/auth/me`), token)).body.user.accountTypePending).toBe(true);
    const res = await putType(token, { accountType: 'personal' }).expect(200);
    expect(res.body).toMatchObject({ changed: true, accountType: 'individual', accountTypePending: false });
    expect((await auth(request(app).get(`${BASE}/auth/me`), token)).body.user.accountTypePending).toBe(false);
  });

  it('personal → business is allowed and logged', async () => {
    const { user, token } = await signIn('customer');
    await putType(token, { accountType: 'business', business: COMPANY }).expect(200);
    const u = await User.findById(user._id).lean();
    expect(u.buyerType).toBe('enterprise');
    expect(u.buyerTypeChanges.at(-1)).toMatchObject({ source: 'customer', from: 'individual', to: 'enterprise' });
    expect(await auditRows(user._id)).toHaveLength(1);
  });

  it('business → personal is refused (403): only accounts can do that', async () => {
    const { user, token } = await signIn('customer', { buyerType: 'enterprise', businessProfile: { ...COMPANY, stateCode: '27' } });
    const res = await putType(token, { accountType: 'personal' }).expect(403);
    expect(res.body.message).toMatch(/accounts team/);
    expect((await User.findById(user._id).lean()).buyerType).toBe('enterprise');
  });

  it('staff logins have no customer type', async () => {
    const { token } = await staff('accounts');
    await putType(token, { accountType: 'business', business: COMPANY }).expect(403);
  });
});

describe('checkout quote over HTTP', () => {
  it('a business account sending buyer.type="individual" still gets no coupon', async () => {
    const { token } = await signIn('customer', { buyerType: 'enterprise', businessProfile: { ...COMPANY, stateCode: '27' } });
    const p = await Product.create({ name: 'Mat', slug: `mat-${++seq}`, description: 'Test product', price: 5000, stock: 'in', brand: 'B', isActive: true });
    await Coupon.create({ code: 'WELCOME10', type: 'percentage', value: 10, isActive: true });
    const res = await auth(request(app).post(`${BASE}/checkout/quote`), token).send({
      items: [{ product: String(p._id), quantity: 1 }], couponCode: 'WELCOME10', buyer: { type: 'individual' },
    }).expect(200);
    expect(res.body.quote).toMatchObject({ couponDiscount: 0, couponErrorCode: 'b2b_no_offers', accountType: 'enterprise', offersAllowed: false, totalAmount: 5000 });
  });
});

describe('accounts screen: /staff/customers', () => {
  const list = (token, qs = '') => auth(request(app).get(`${BASE}/staff/customers${qs}`), token);
  const change = (token, id, body) => auth(request(app).put(`${BASE}/staff/customers/${id}/account-type`), token).send(body);
  const seedCustomers = (n, extra = {}) => User.insertMany(Array.from({ length: n }, (_, i) => ({
    name: `Cust ${i}`, email: `cust${i}-${++seq}@example.com`, passwordHash: 'x', role: 'customer', ...extra,
  })));

  it.each([
    ['sales staff', () => staff('sales')],
    ['a sales HEAD', () => staff('sales', { staff: { team: 'sales', active: true, isHead: true } })],
    ['an inactive accounts login', () => signIn('staff', { staff: { team: 'accounts', active: false } })],
    ['a customer', () => signIn('customer')],
  ])('%s gets 403 on list, read and change', async (_label, who) => {
    const { token } = await who();
    const [c] = await seedCustomers(1);
    expect((await list(token)).status).toBe(403);
    expect((await auth(request(app).get(`${BASE}/staff/customers/${c._id}`), token)).status).toBe(403);
    expect((await change(token, c._id, { accountType: 'business', business: COMPANY, reason: 'GST invoice' })).status).toBe(403);
    expect((await User.findById(c._id).lean()).buyerType).toBeUndefined();
  });

  it('no login → 401', async () => {
    await request(app).get(`${BASE}/staff/customers`).expect(401);
  });

  it('cursor pagination: exact page boundary, no duplicates, no gaps, last page has no cursor', async () => {
    const { token } = await staff('accounts');
    await seedCustomers(5);
    const p1 = (await list(token, '?limit=2').expect(200)).body;
    expect(p1.customers).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = (await list(token, `?limit=2&cursor=${p1.nextCursor}`)).body;
    const p3 = (await list(token, `?limit=2&cursor=${p2.nextCursor}`)).body;
    expect(p3.customers).toHaveLength(1);
    expect(p3.nextCursor).toBeNull();
    const ids = [...p1.customers, ...p2.customers, ...p3.customers].map((c) => c.id);
    expect(new Set(ids).size).toBe(5);

    // Exactly a full page left → no phantom next page.
    const { body: exact } = await list(token, '?limit=5');
    expect(exact.customers).toHaveLength(5);
    expect(exact.nextCursor).toBeNull();
    // Staff/admin logins are never listed.
    expect(ids).not.toContain(String((await User.findOne({ role: 'staff' }))._id));
  });

  it('a bad cursor is a 400, an oversize limit is capped at 50', async () => {
    const { token } = await staff('accounts');
    await list(token, '?cursor=nope').expect(400);
    await seedCustomers(55);
    expect((await list(token, '?limit=500')).body.customers).toHaveLength(50);
  });

  it('search by name, email, phone, GSTIN; filters business / likely business', async () => {
    const { token } = await signIn('admin');
    await User.create([
      { name: 'Fathima Traders', email: 'ft@example.com', passwordHash: 'x', phone: '9876543210' },
      { name: 'Ravi', email: 'ravi@example.com', passwordHash: 'x', buyerType: 'enterprise', businessProfile: { ...COMPANY, stateCode: '27' } },
      { name: 'Gupta', email: 'gupta@example.com', passwordHash: 'x', businessProfile: { legalName: 'Gupta Co', gstin: '29AAPFU0939F1ZR', stateCode: '29' } },
    ]);
    const names = async (qs) => (await list(token, qs)).body.customers.map((c) => c.name).sort();
    expect(await names('?q=fathima')).toEqual(['Fathima Traders']);
    expect(await names('?q=ravi@')).toEqual(['Ravi']);
    expect(await names('?q=98765%2043210')).toEqual(['Fathima Traders']);
    expect(await names(`?q=${GSTIN.toLowerCase()}`)).toEqual(['Ravi']);
    expect(await names('?q=ABC%20Motors')).toEqual(['Ravi']);
    expect(await names('?q=.*')).toEqual([]);                 // regex-escaped
    expect(await names('?filter=business')).toEqual(['Ravi']);
    expect(await names('?filter=likely_business')).toEqual(['Gupta']);
    await list(token, '?filter=everyone').expect(400);
  });

  it('accounts switches a customer to business: saved, history (who/when/old→new/why) + AuditLog', async () => {
    const { user: fathima, token } = await staff('accounts', { name: 'Fathima' });
    const [c] = await seedCustomers(1);
    const res = await change(token, c._id, {
      accountType: 'business', business: COMPANY, reason: 'Buys for his garage, has GST', expectedType: 'individual',
    }).expect(200);
    expect(res.body.customer).toMatchObject({ accountType: 'enterprise', business: { gstin: GSTIN, tradeName: 'ABC Auto' } });
    expect(res.body.customer.changes[0]).toMatchObject({
      byName: 'Fathima', source: 'accounts', from: 'individual', to: 'enterprise',
      reason: 'Buys for his garage, has GST', after: { gstin: GSTIN },
    });
    const u = await User.findById(c._id).lean();
    expect(String(u.buyerTypeChanges[0].by)).toBe(String(fathima._id));
    expect(u.buyerTypeChanges[0].at).toBeInstanceOf(Date);
    const [log] = await auditRows(c._id);
    expect(log).toMatchObject({ action: 'UPDATE', details: expect.objectContaining({ from: 'individual', to: 'enterprise' }) });
    expect(String(log.user)).toBe(String(fathima._id));
  });

  it('switch back to personal keeps the company details, and needs a reason', async () => {
    const { token } = await staff('accounts');
    const [c] = await seedCustomers(1, { buyerType: 'enterprise', businessProfile: { ...COMPANY, stateCode: '27' } });
    await change(token, c._id, { accountType: 'personal' }).expect(400);
    await change(token, c._id, { accountType: 'personal', reason: 'Personal car' }).expect(200);
    const u = await User.findById(c._id).lean();
    expect(u.buyerType).toBe('individual');
    expect(u.businessProfile.gstin).toBe(GSTIN);
  });

  it('editing GST details only is logged old → new', async () => {
    const { token } = await staff('accounts');
    const [c] = await seedCustomers(1, { buyerType: 'enterprise', businessProfile: { ...COMPANY, stateCode: '27' } });
    await change(token, c._id, {
      accountType: 'business', business: { ...COMPANY, gstin: '29AAPFU0939F1ZR' }, reason: 'Moved to Karnataka',
    }).expect(200);
    const u = await User.findById(c._id).lean();
    expect(u.buyerTypeChanges.at(-1)).toMatchObject({ before: { gstin: GSTIN }, after: { gstin: '29AAPFU0939F1ZR' } });
    expect(u.businessProfile.stateCode).toBe('29');
  });

  it('fixing company details keeps the saved billing address; another state does not', async () => {
    const { token } = await staff('accounts');
    const billingAddress = { addressLine1: '1 Test Road', city: 'Pune', state: 'Maharashtra', stateCode: '27', postalCode: '411001', country: 'India' };
    const [c] = await seedCustomers(1, { buyerType: 'enterprise', businessProfile: { ...COMPANY, stateCode: '27', billingAddress } });
    await change(token, c._id, { accountType: 'business', business: { ...COMPANY, tradeName: 'ABC Cars' }, reason: 'Trade name was wrong' }).expect(200);
    let u = await User.findById(c._id).lean();
    expect(u.businessProfile).toMatchObject({ tradeName: 'ABC Cars', billingAddress });
    // Same details again: nothing to change (a kept address is not a change).
    await change(token, c._id, { accountType: 'business', business: { ...COMPANY, tradeName: 'ABC Cars' }, reason: 'Same again' }).expect(400);

    await change(token, c._id, { accountType: 'business', business: { ...COMPANY, gstin: '29AAPFU0939F1ZR' }, reason: 'Moved to Karnataka' }).expect(200);
    u = await User.findById(c._id).lean();
    expect(u.businessProfile.billingAddress?.addressLine1).toBeUndefined();
  });

  it('a bad GSTIN is refused and nothing changes', async () => {
    const { token } = await staff('accounts');
    const [c] = await seedCustomers(1);
    await change(token, c._id, { accountType: 'business', business: { ...COMPANY, gstin: BAD_CHECKSUM }, reason: 'x yz' }).expect(400);
    expect((await User.findById(c._id).lean()).buyerType).toBeUndefined();
  });

  it('a stale screen (someone already switched it) → 409, one change recorded', async () => {
    const { token } = await staff('accounts');
    const [c] = await seedCustomers(1);
    const body = { accountType: 'business', business: COMPANY, reason: 'Has GST', expectedType: 'individual' };
    await change(token, c._id, body).expect(200);
    await change(token, c._id, body).expect(409);
    expect((await User.findById(c._id).lean()).buyerTypeChanges).toHaveLength(1);
  });

  it('two accounts staff switching at the same moment → one change', async () => {
    const { token: a } = await staff('accounts');
    const { token: b } = await staff('accounts');
    const [c] = await seedCustomers(1);
    const body = { accountType: 'business', business: COMPANY, reason: 'Has GST', expectedType: 'individual' };
    const codes = (await Promise.all([change(a, c._id, body), change(b, c._id, body)])).map((r) => r.status).sort();
    expect(codes[0]).toBe(200);
    expect([400, 409]).toContain(codes[1]);
    expect((await User.findById(c._id).lean()).buyerTypeChanges).toHaveLength(1);
  });

  it('a staff login cannot be given a customer type; unknown id → 404', async () => {
    const { user: other } = await staff('sales');
    const { token } = await staff('accounts');
    await change(token, other._id, { accountType: 'business', business: COMPANY, reason: 'nope' }).expect(404);
    await change(token, '64b000000000000000000000', { accountType: 'business', business: COMPANY, reason: 'nope' }).expect(404);
  });
});
