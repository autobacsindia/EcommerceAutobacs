/**
 * Coupon follow-ups — REAL database, REAL transactions, and the routes over HTTP.
 *
 * What must never break:
 *   - nobody is assigned until a person picks; two pickers → exactly one owner;
 *   - a lead the customer already has is used and its owner is respected, never a duplicate;
 *   - a paid customer cannot be picked, and paying later closes the follow-up;
 *   - expired, cancelled and refunded coupons are told apart;
 *   - a customer who replied STOP is flagged; nothing is ever sent;
 *   - a filtered list skips and repeats nobody.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { useTransactionalDb } from './helpers/replicaSet.js';

process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_key';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'rzp_test_secret';
delete process.env.REDIS_URL;

let login = null;
// Only the sign-in is faked; the real role checks run.
const realAuth = await import('../middleware/authMiddleware.js');
jest.unstable_mockModule('../middleware/authMiddleware.js', () => ({ ...realAuth, protect: (req, _res, next) => { req.user = login; next(); } }));

const M = {};
for (const name of ['Product', 'User', 'Order', 'Coupon', 'Payment', 'Lead', 'MetaLead', 'Cart', 'QrCampaign', 'QrRegistration', 'CouponUserUsage', 'CouponRedemption', 'WhatsAppOptOut', 'SalesActivity']) {
  M[name] = (await import(`../models/${name}.js`)).default;
}
const { default: orderService } = await import('../services/orderService.js');
const { default: razorpayService } = await import('../services/razorpayService.js');
const { default: leadSync } = await import('../services/leadSyncService.js');
const qr = await import('../services/qrCouponService.js');
const gifts = await import('../services/salesCouponService.js');
const team = await import('../services/teamLeadService.js');
const { pickCouponCustomer } = await import('../services/couponFollowUp/pick.js');
const { chooseHolder } = await import('../services/couponFollowUp/holders.js');
const { NO_BUY_REASON_KEYS } = await import('../config/leadConstants.js');
const { default: qrRoutes } = await import('../routes/qrCampaigns.js');
const { default: giftRoutes } = await import('../routes/salesCoupons.js');
const { errorHandler } = await import('../middleware/errorMiddleware.js');

jest.setTimeout(90000);
const DAY = 86_400_000;
const PHONE = '9847012314';
const EMAIL = 'vyshnav@example.com';
let seq = 0;
const uniq = () => `${Date.now()}${++seq}`;
const staff = (name, teamName = 'sales') => M.User.create({
  name, email: `s${uniq()}@x.com`, passwordHash: 'x', role: 'staff', staff: { team: teamName, active: true, subRole: 'executive' },
});
const campaign = () => M.QrCampaign.create({ slug: `c-${uniq()}`, name: 'New Year', status: 'live', endsAt: new Date(Date.now() + 7 * DAY) });
async function took(c, over = {}) {
  await qr.register(c.slug, { name: 'Vyshnav K', phone: PHONE, email: EMAIL, requestId: `req-${uniq()}-abcdef`, source: 'instagram', ...over });
  return M.QrRegistration.findOne({ phone: over.phone ?? PHONE }).lean();
}
const product = () => M.Product.create({ name: 'Part', slug: `part-${uniq()}`, description: 'x', price: 30000, stock: 'in', brand: 'B', isActive: true });
const buyer = (email = EMAIL) => M.User.create({ name: 'V', email, passwordHash: 'x', isVerified: true });
const order = async (user, couponCode) => orderService.createOrder(user._id, [{ product: (await product())._id, quantity: 1, price: 1 }],
  { fullName: 'V', phone: PHONE, addressLine1: '1 St', city: 'Kochi', state: 'KL', postalCode: '682001', country: 'India' }, { couponCode });
const pay = (o) => razorpayService.handlePaymentCaptured({ payment: { entity: {
  id: `pay_${o._id}`, order_id: `order_${o._id}`, amount: Math.round(o.totalAmount * 100), currency: 'INR', method: 'card', notes: { orderId: String(o._id) },
} } });
const paidLead = (o) => M.Order.findById(o._id).lean().then((doc) => leadSync.upsertFromOrder(doc));
const list = (c, actor, show = '') => qr.listRegistrations(String(c._id), { actor, show });
const one = async (c, actor) => (await list(c, actor)).registrations[0];

beforeAll(async () => {
  await useTransactionalDb({ warmUp: true });
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
});
afterEach(async () => {
  for (const key in mongoose.connection.collections) await mongoose.connection.collections[key].deleteMany();
});

describe('picking', () => {
  it('belongs to nobody until picked, then is my lead with the coupon and a next follow-up', async () => {
    const [asha, c] = [await staff('Asha'), await campaign()];
    const r = await took(c);
    expect((await one(c, asha)).followUp).toMatchObject({ state: 'free', name: null });
    expect(await M.Lead.countDocuments({ assignedRep: { $ne: null } })).toBe(0);

    const out = await pickCouponCustomer(asha, 'qr', r._id);
    expect(out).toMatchObject({ outcome: 'claimed', followUp: { state: 'held', mine: true, name: 'Asha', overdue: false } });
    const mine = await team.listTeamLeads(asha, { view: 'mine' });
    expect(mine.leads).toHaveLength(1);
    expect(mine.leads[0]).toMatchObject({
      id: out.followUp.leadId, contact: { phone: PHONE }, noMessages: false,
      coupon: { kind: 'qr', code: r.code, status: 'unused', minOrder: 25000, stage: { key: 'took' }, noBuyReason: null },
    });
    expect(new Date(mine.leads[0].nextFollowUp.at).getTime()).toBeGreaterThan(Date.now());
    expect(mine.leads[0].coupon.reasons.map((x) => x.key)).toEqual(NO_BUY_REASON_KEYS);
    expect(await M.Lead.countDocuments()).toBe(1);
  });

  it('two people at once: one owner, the other is told who, and one lead is counted', async () => {
    const [asha, binu, c] = [await staff('Asha'), await staff('Binu'), await campaign()];
    const r = await took(c);
    const outs = await Promise.all([asha, binu, asha, binu].map((u) => pickCouponCustomer(u, 'qr', r._id)));
    const winners = new Set(outs.filter((o) => ['claimed', 'already_yours'].includes(o.outcome)).map((o) => o.followUp.name));
    expect(winners.size).toBe(1);
    expect(outs.filter((o) => o.outcome === 'taken').every((o) => o.followUp.name === [...winners][0] && !o.followUp.mine)).toBe(true);
    expect(await M.Lead.countDocuments({ assignedRep: { $ne: null } })).toBe(1);
    expect(await M.SalesActivity.countDocuments()).toBe(1);
  });

  it('makes the lead when the sign-up could not', async () => {
    const [asha, c] = [await staff('Asha'), await campaign()];
    const r = await took(c);
    await M.Lead.deleteMany();
    expect((await pickCouponCustomer(asha, 'qr', r._id)).outcome).toBe('claimed');
    expect(await M.Lead.findOne().lean()).toMatchObject({ primarySource: 'qr_coupon', phone: PHONE });
  });

  it('uses the open lead the customer already has, and its owner keeps them', async () => {
    const [asha, binu, c] = [await staff('Asha'), await staff('Binu'), await campaign()];
    const r = await took(c);
    // An older lead keyed by the phone alone: a different document from the coupon's own.
    const old = await M.Lead.create({ identityKey: `phone:${PHONE}`, phone: PHONE, name: 'V', primarySource: 'instagram_dm', sources: [{ type: 'instagram_dm' }] });
    await team.followUp(binu, String(old._id));

    expect(await pickCouponCustomer(asha, 'qr', r._id)).toMatchObject({ outcome: 'taken', followUp: { name: 'Binu', leadId: String(old._id) } });
    expect(await M.Lead.countDocuments({ status: 'lost' })).toBe(0); // a refused pick changes nothing

    expect(await pickCouponCustomer(binu, 'qr', r._id)).toMatchObject({ outcome: 'already_yours', followUp: { leadId: String(old._id) } });
    const [kept, spare] = [await M.Lead.findById(old._id).lean(), await M.Lead.findOne({ _id: { $ne: old._id } }).lean()];
    expect(kept.sources.map((s) => s.type)).toEqual(['instagram_dm', 'qr_coupon']);
    expect(spare).toMatchObject({ status: 'lost', resolution: { reason: 'duplicate' } });
    await pickCouponCustomer(binu, 'qr', r._id);
    expect((await M.Lead.findById(old._id).lean()).sources).toHaveLength(2);
    expect((await one(c, asha)).followUp).toMatchObject({ state: 'held', name: 'Binu', mine: false });
  });

  it('respects a Meta lead someone is working', async () => {
    const [asha, binu, c] = [await staff('Asha'), await staff('Binu'), await campaign()];
    const r = await took(c);
    const meta = new mongoose.Types.ObjectId();
    await M.MetaLead.collection.insertOne({ _id: meta, sourceKey: 'k', phoneKey: PHONE, name: 'V', followingUpBy: binu._id, followingUpName: 'Binu' });
    expect(await pickCouponCustomer(asha, 'qr', r._id)).toMatchObject({ outcome: 'taken', followUp: { kind: 'meta', name: 'Binu' } });
    expect(await pickCouponCustomer(binu, 'qr', r._id)).toMatchObject({ outcome: 'already_yours', followUp: { kind: 'meta', leadId: String(meta) } });
    expect(await M.Lead.countDocuments({ assignedRep: { $ne: null } })).toBe(0);
  });

  it('a lead the team closed stays closed', async () => {
    const [asha, c] = [await staff('Asha'), await campaign()];
    const r = await took(c);
    await M.Lead.updateMany({}, { status: 'lost', resolution: { reason: 'not_interested', at: new Date() } });
    expect(await pickCouponCustomer(asha, 'qr', r._id)).toMatchObject({ outcome: 'closed', followUp: { closedReason: 'Not interested' } });
  });

  it('marketing sees the list and cannot pick; other teams see nothing', async () => {
    const app = express();
    app.use(express.json(), (req, _res, next) => { req.id = 't'; next(); });
    app.use('/qr', qrRoutes); app.use('/gift', giftRoutes); app.use(errorHandler);
    const http = app.listen(0, '127.0.0.1');
    try {
      const c = await campaign();
      const r = await took(c);
      login = await staff('Mark', 'marketing');
      expect((await request(http).get(`/qr/${c._id}/registrations`)).body).toMatchObject({ canPick: false });
      expect((await request(http).post(`/qr/registrations/${r._id}/follow-up`)).status).toBe(403);
      login = await staff('Pro', 'procurement');
      expect((await request(http).post(`/qr/registrations/${r._id}/follow-up`)).status).toBe(403);
      login = await staff('Asha');
      expect(await request(http).post(`/qr/registrations/${r._id}/follow-up`)).toMatchObject({ status: 200, body: { success: true, outcome: 'claimed' } });
      login = await staff('Binu');
      const lost = await request(http).post(`/qr/registrations/${r._id}/follow-up`);
      expect(lost).toMatchObject({ status: 409, body: { success: false, outcome: 'taken', message: 'Asha is already following up this customer.' } });
      expect((await request(http).post('/qr/registrations/nope/follow-up')).status).toBe(404);
    } finally { http.close(); login = null; }
  });
});

describe('how far they got, and buying', () => {
  it('in the cart now → order placed → paid closes the follow-up', async () => {
    const [asha, c] = [await staff('Asha'), await campaign()];
    const [r, u] = [await took(c), await buyer()];
    await M.Cart.create({ user: u._id, items: [{ product: (await product())._id, quantity: 1, price: 30000 }], couponCode: r.code });
    expect((await one(c, asha)).stage.key).toBe('cart');
    await pickCouponCustomer(asha, 'qr', r._id);

    const o = await order(u, r.code);
    expect(await one(c, asha)).toMatchObject({ status: 'waiting', stage: { key: 'checkout' }, followUp: { state: 'held' } });
    await pay(o); await paidLead(o); await paidLead(o);
    expect(await M.Lead.findOne().lean()).toMatchObject({ status: 'won', hasPurchased: true });
    expect(await one(c, asha)).toMatchObject({ status: 'used', followUp: { state: 'bought' } });
    expect((await pickCouponCustomer(await staff('Binu'), 'qr', r._id)).outcome).toBe('bought');
  });

  it('a follow-up kept on a lead without the e-mail closes too, once, with its owner', async () => {
    const [asha, c] = [await staff('Asha'), await campaign()];
    const [r, u] = [await took(c), await buyer()];
    const old = await M.Lead.create({ identityKey: `phone:${PHONE}`, phone: PHONE, primarySource: 'instagram_dm', sources: [{ type: 'instagram_dm' }] });
    await team.followUp(asha, String(old._id));
    await pickCouponCustomer(asha, 'qr', r._id);
    const o = await order(u); // bought WITHOUT the coupon
    await pay(o); await paidLead(o); await paidLead(o);
    const lead = await M.Lead.findById(old._id).lean();
    expect(lead).toMatchObject({ status: 'won', hasPurchased: true });
    expect(lead.assignedRep).toBeTruthy();
    expect(lead.activities.filter((a) => a.meta?.couponFollowUp)).toHaveLength(1);
    expect((await one(c, asha)).followUp.state).toBe('bought');
  });

  it('expired can still be picked; a refunded buyer is neither bought nor waiting to be picked', async () => {
    const [asha, c] = [await staff('Asha'), await campaign()];
    const [r, u] = [await took(c), await buyer()];
    const o = await order(u, r.code);
    await pay(o); await paidLead(o);
    await M.Order.updateOne({ _id: o._id }, { paymentStatus: 'refunded' });
    expect(await one(c, asha)).toMatchObject({ status: 'returned', followUp: { state: 'closed' } });
    expect((await pickCouponCustomer(asha, 'qr', r._id)).outcome).toBe('closed');

    const late = await took(c, { phone: '9847012399', email: 'late@example.com' });
    await M.QrRegistration.updateOne({ _id: late._id }, { expiresAt: new Date(Date.now() - 1000) });
    expect((await pickCouponCustomer(asha, 'qr', late._id)).outcome).toBe('claimed');
    expect((await team.listTeamLeads(asha, { view: 'mine' })).leads[0].coupon.status).toBe('expired');
  });

  it('an order left unpaid and cancelled can be picked', async () => {
    const [asha, c] = [await staff('Asha'), await campaign()];
    const [r, u] = [await took(c), await buyer()];
    const o = await order(u, r.code);
    await M.Order.updateOne({ _id: o._id }, { status: 'cancelled', paymentStatus: 'cancelled' });
    expect((await one(c, asha)).status).toBe('unused');
    expect((await pickCouponCustomer(asha, 'qr', r._id)).outcome).toBe('claimed');
  });
});

describe('the follow-up itself', () => {
  it('keeps why they did not buy, in the lead, its history and the coupon list', async () => {
    const [asha, c] = [await staff('Asha'), await campaign()];
    const r = await took(c);
    const { followUp: { leadId } } = await pickCouponCustomer(asha, 'qr', r._id);
    await expect(team.recordFollowUp(asha, leadId, { status: 'responded', noBuyReason: 'x' })).rejects.toThrow('Pick why');
    await expect(team.recordFollowUp(asha, leadId, { status: 'responded', noBuyReason: 'other' })).rejects.toThrow('Type the reason');
    await team.recordFollowUp(asha, leadId, { status: 'responded', note: 'Wants 10% off', noBuyReason: 'price' });
    const { lead } = await team.getTeamLead(asha, leadId);
    expect(lead.coupon.noBuyReason).toEqual({ key: 'price', label: 'Price too high' });
    expect(JSON.stringify(lead.history)).toContain('Price too high');
    expect((await one(c, asha)).followUp.noBuyReason).toBe('Price too high');
    await team.recordFollowUp(asha, leadId, { status: 'no_response' }); // an older app sends none: the last reason stays
    expect((await M.Lead.findById(leadId).lean()).noBuyReason).toBe('price');
  });

  it('ignores the reason on a lead with no coupon', async () => {
    const asha = await staff('Asha');
    const l = await M.Lead.create({ identityKey: 'phone:9000000001', phone: '9000000001', primarySource: 'consultation', sources: [{ type: 'consultation' }] });
    await team.followUp(asha, String(l._id));
    await team.recordFollowUp(asha, String(l._id), { status: 'responded', noBuyReason: 'price' });
    expect((await M.Lead.findById(l._id).lean()).noBuyReason).toBeUndefined();
    expect((await team.getTeamLead(asha, String(l._id))).lead.coupon).toBeNull();
  });

  it('flags a customer who replied STOP, in the list and on the lead', async () => {
    const [asha, c] = [await staff('Asha'), await campaign()];
    const r = await took(c);
    await M.WhatsAppOptOut.collection.insertOne({ _id: `+91${PHONE}` });
    expect((await one(c, asha)).noMessages).toBe(true);
    const { followUp } = await pickCouponCustomer(asha, 'qr', r._id);
    expect((await team.getTeamLead(asha, followUp.leadId)).lead.noMessages).toBe(true);
  });
});

it('a filtered list walks every person once, across pages', async () => {
  const [asha, c] = [await staff('Asha'), await campaign()];
  const now = Date.now();
  await M.QrRegistration.collection.insertMany(Array.from({ length: 130 }, (_, i) => {
    const phone = String(9000000000 + i);
    return {
      _id: new mongoose.Types.ObjectId(), campaign: c._id, name: `P${i}`, phone, phoneKey: phone, email: `p${i}@x.com`, emailKey: `p${i}@x.com`,
      code: `AAAA${i}`, coupon: new mongoose.Types.ObjectId(), requestId: `r${i}`, source: 'instagram', createdAt: new Date(now), expiresAt: new Date(now + DAY),
    };
  }));
  const regs = await M.QrRegistration.find().sort({ _id: 1 }).lean();
  for (const r of regs.slice(0, 3)) await pickCouponCustomer(asha, 'qr', r._id);
  const walk = async (show) => {
    const ids = []; let cursor = null; let pages = 0;
    do {
      const p = await qr.listRegistrations(String(c._id), { actor: asha, show, cursor });
      expect(p.registrations.length).toBeLessThanOrEqual(25);
      ids.push(...p.registrations.map((x) => x.id)); cursor = p.nextCursor; pages += 1;
    } while (cursor && pages < 20);
    expect(new Set(ids).size).toBe(ids.length);
    return ids.length;
  };
  expect(await walk('to_follow_up')).toBe(127);
  expect(await walk('following')).toBe(3);
  expect(await walk('not_bought')).toBe(130);
  expect(await walk('bought')).toBe(0);
  expect(await walk('')).toBe(130);
});

describe('gift coupons', () => {
  it('only the seller who made it, for its customer', async () => {
    const [asha, binu] = [await staff('Asha'), await staff('Binu')];
    const g = await gifts.createSalesCoupon(asha, { name: 'Gift', customerPhone: PHONE, customerName: 'Rahul', type: 'fixed', value: 1000 });
    expect(await M.Lead.countDocuments()).toBe(0);
    await expect(pickCouponCustomer(binu, 'gift', g.id)).rejects.toThrow('Coupon not found');
    const out = await pickCouponCustomer(asha, 'gift', g.id);
    expect(out).toMatchObject({ outcome: 'claimed', followUp: { mine: true } });
    expect((await team.getTeamLead(asha, out.followUp.leadId)).lead.coupon).toMatchObject({ kind: 'gift', code: g.code, minOrder: 25000 });
    expect((await gifts.listMySalesCoupons(asha)).coupons[0].followUp).toMatchObject({ state: 'held', mine: true });
  });
});

it('a purchase from before the coupon does not count as buying with it', () => {
  const since = new Date('2026-12-20');
  const won = (at) => [{ _id: 'l', phone: PHONE, status: 'won', convertedAt: new Date(at), sources: [] }];
  const p = { ref: 'r', phone: PHONE, since };
  expect(chooseHolder(p, won('2026-12-01'), [], 'me').state).toBe('free');
  expect(chooseHolder(p, won('2026-12-21'), [], 'me').state).toBe('bought');
});
