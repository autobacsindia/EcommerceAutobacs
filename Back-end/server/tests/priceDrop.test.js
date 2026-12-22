/**
 * "A saved item got cheaper" (services/priceDropService.js and its product hook).
 *
 *   - any price change on save() or findByIdAndUpdate() queues one check carrying the
 *     earlier prices; other edits queue nothing; a queue failure never fails the edit
 *   - only a real drop on something that can be bought is announced, at today's price
 *   - one notification per customer per drop, retries and double runs included, and at
 *     most one phone notification a day; the in-app list keeps each drop
 *   - the feature switch is off by default and stops queued jobs too
 *
 * Expo and the queue are stand-ins; nothing is sent.
 */
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

const queued = [];
const enqueuePriceDropCheck = jest.fn();
const queue = { add: (name, data, opts) => { queued.push({ name, data, opts }); return Promise.resolve({}); } };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => queue, getSearchSyncQueue: () => queue,
  enqueueNotification: () => {}, enqueuePriceDropCheck,
}));
let on = true;
jest.unstable_mockModule('../services/featureFlagService.js', () => ({ isFeatureOn: async () => on }));

const dbHandler = await import('./db-handler.js');
const { default: Product } = await import('../models/Product.js');
const { default: User } = await import('../models/User.js');
const { default: Wishlist } = await import('../models/Wishlist.js');
const { default: AppInboxItem } = await import('../models/AppInboxItem.js');
const { registerDevice } = await import('../services/appPush/appPushService.js');
const { ExpoTransportError } = await import('../services/hr/notify/expoPush.js');
const { buildIndexes } = await import('../scripts/create-app-push-indexes.js');
const { checkPriceDrop, sendPriceDropPush, PRICE_DROP_PUSH_JOB } = await import('../services/priceDropService.js');
const { biggestDrop, pricesChanged, snapshotPrices } = await import('../utils/priceDropDetect.js');
const { findFlagDef } = await import('../config/featureFlags.js');

beforeAll(async () => {
  await dbHandler.connect();
  await buildIndexes({ apply: true, log: () => {} });
});
beforeEach(() => { queued.length = 0; enqueuePriceDropCheck.mockReset(); on = true; });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

let n = 0;
const makeProduct = (over = {}) => {
  n += 1;
  return Product.create({ name: `Seat cover ${n}`, description: 'A valid product description.', price: 1000, stock: 'in', slug: `seat-cover-${n}`, isActive: true, ...over });
};
const makeCustomer = async ({ phone = true } = {}) => {
  n += 1;
  const user = await User.create({ name: `Asha ${n}`, email: `asha${n}@example.com`, phone: '9876543210', passwordHash: 'x' });
  if (phone) await registerDevice(user, { token: `ExponentPushToken[${String(n).padEnd(12, 'x')}]`, platform: 'android' });
  return user;
};
const saveItem = (user, product, name = 'My list') => Wishlist.create({ user: user._id, name, items: [{ product: product._id }] });
const fakeExpo = (failTimes = 0) => {
  const calls = [];
  let left = failTimes;
  return {
    calls,
    sendExpoPush: async (messages) => {
      if (left > 0) { left -= 1; throw new ExpoTransportError('503', 503); }
      calls.push(messages);
      return messages.map((_, i) => ({ ok: true, id: `t${i}` }));
    },
  };
};
const setPrice = (p, price) => Product.collection.updateOne({ _id: p._id }, { $set: { price } });

describe('the product hook', () => {
  it('queues the earlier price on both write paths, up or down', async () => {
    const p = await makeProduct();
    expect(enqueuePriceDropCheck).not.toHaveBeenCalled(); // a new product has no earlier price
    await Product.findByIdAndUpdate(p._id, { $set: { price: 900 } });
    expect(enqueuePriceDropCheck).toHaveBeenLastCalledWith(String(p._id), { '': 1000 });
    const doc = await Product.findById(p._id);
    doc.price = 1200;
    await doc.save();
    expect(enqueuePriceDropCheck).toHaveBeenLastCalledWith(String(p._id), { '': 900 });
    expect(enqueuePriceDropCheck).toHaveBeenCalledTimes(2);
  });

  it('stays quiet for other edits and for the same price saved again', async () => {
    const p = await makeProduct();
    await Product.findByIdAndUpdate(p._id, { stock: 'low' });
    await Product.findByIdAndUpdate(p._id, { price: 1000 });
    expect(enqueuePriceDropCheck).not.toHaveBeenCalled();
  });

  it('an ended sale going back to the full price is not a change', async () => {
    const p = await makeProduct({ price: 800, originalPrice: 1000, saleEndsAt: new Date(Date.now() - 1000) });
    await Product.findByIdAndUpdate(p._id, { $set: { price: 1000 }, $unset: { originalPrice: '', saleEndsAt: '' } });
    expect(enqueuePriceDropCheck).not.toHaveBeenCalled();
  });
});

describe('what counts as a drop', () => {
  const id = (c) => c.repeat(24);
  it('ignores rises, tiny drops, likely typing mistakes and items out of stock', () => {
    const at = (price, stock = 'in') => biggestDrop({ '': 1000 }, { price, stock });
    expect(at(1000)).toBeNull();
    expect(at(1100)).toBeNull();
    expect(at(995)).toBeNull();
    expect(at(100)).toBeNull();
    expect(at(800, 'out')).toBeNull();
    expect(at(800)).toEqual({ targetId: '', label: '', was: 1000, now: 800 });
  });

  it('compares each model with itself, so a new cheaper model is not a drop', () => {
    const a = { _id: id('a'), label: 'i20', price: 1000, stock: 'in' };
    const b = { _id: id('b'), label: 'Creta', price: 2000, stock: 'in' };
    const before = snapshotPrices({ variants: [a, b] });
    const added = { variants: [a, b, { _id: id('c'), label: 'Alto', price: 500, stock: 'in' }] };
    expect(pricesChanged(before, snapshotPrices(added))).toBe(false);
    expect(biggestDrop(before, added)).toBeNull();
    expect(biggestDrop(before, { variants: [{ ...a, price: 950 }, { ...b, price: 1500 }] }))
      .toEqual({ targetId: id('b'), label: 'Creta', was: 2000, now: 1500 });
  });
});

describe('telling customers', () => {
  it('one job per customer who saved it, however many lists; nobody else', async () => {
    const [p, other] = [await makeProduct(), await makeProduct()];
    const [a, b, c] = [await makeCustomer(), await makeCustomer(), await makeCustomer()];
    await saveItem(a, p); await saveItem(a, p, 'Second list'); await saveItem(b, p); await saveItem(c, other);
    await setPrice(p, 800);
    expect(await checkPriceDrop(String(p._id), { '': 1000 })).toEqual({ status: 'ok', customers: 2 });
    expect(queued.map((q) => q.data.userId).sort()).toEqual([String(a._id), String(b._id)].sort());
    expect(queued.every((q) => q.name === PRICE_DROP_PUSH_JOB && !q.opts.jobId.includes(':'))).toBe(true);
  });

  it('a mistake corrected before the check tells nobody', async () => {
    const p = await makeProduct();
    await saveItem(await makeCustomer(), p);
    expect(await checkPriceDrop(String(p._id), { '': 1000 })).toEqual({ status: 'no-drop' });
    expect(queued).toHaveLength(0);
  });

  const queueFor = async (p, was = 1000) => {
    queued.length = 0;
    await checkPriceDrop(String(p._id), { '': was });
    return queued[0].data;
  };

  it('sends once with the price from the database; a repeat and two at once add nothing', async () => {
    const [p, u] = [await makeProduct(), await makeCustomer()];
    await saveItem(u, p);
    await setPrice(p, 800);
    const job = await queueFor(p);
    const expo = fakeExpo();
    await Promise.all([sendPriceDropPush(job, expo), sendPriceDropPush(job, expo)]);
    await sendPriceDropPush(job, expo);
    expect(expo.calls).toHaveLength(1);
    expect(expo.calls[0][0]).toMatchObject({
      title: 'Price drop on a saved item', body: `${p.name} is now ₹800, down from ₹1,000.`,
      data: { type: 'product', slug: p.slug, url: `/product/${p.slug}` },
    });
    expect(await AppInboxItem.countDocuments({ user: u._id })).toBe(1);
  });

  it('Expo down: the retry sends once', async () => {
    const [p, u] = [await makeProduct(), await makeCustomer()];
    await saveItem(u, p);
    await setPrice(p, 800);
    const job = await queueFor(p);
    const expo = fakeExpo(1);
    await expect(sendPriceDropPush(job, expo)).rejects.toThrow();
    expect((await sendPriceDropPush(job, expo)).status).toBe('sent');
    expect(expo.calls).toHaveLength(1);
    expect(await AppInboxItem.countDocuments({ user: u._id })).toBe(1);
  });

  it('a second product the same day goes to the in-app list only', async () => {
    const [p, q, u] = [await makeProduct(), await makeProduct(), await makeCustomer()];
    await Wishlist.create({ user: u._id, name: 'My list', items: [{ product: p._id }, { product: q._id }] });
    await setPrice(p, 800); await setPrice(q, 700);
    const expo = fakeExpo();
    expect((await sendPriceDropPush(await queueFor(p), expo)).status).toBe('sent');
    expect((await sendPriceDropPush(await queueFor(q), expo)).status).toBe('skipped');
    expect(expo.calls).toHaveLength(1);
    expect(await AppInboxItem.countDocuments({ user: u._id })).toBe(2);
  });

  it('alerts turned off (no registered phone): in-app list only', async () => {
    const [p, u] = [await makeProduct(), await makeCustomer({ phone: false })];
    await saveItem(u, p);
    await setPrice(p, 800);
    const expo = fakeExpo();
    expect((await sendPriceDropPush(await queueFor(p), expo)).status).toBe('no-device');
    expect(expo.calls).toHaveLength(0);
    expect(await AppInboxItem.countDocuments({ user: u._id })).toBe(1);
  });

  it('says nothing when the price went back up, the item was unsaved, or the account is gone', async () => {
    const [p, u] = [await makeProduct(), await makeCustomer()];
    await saveItem(u, p);
    await setPrice(p, 800);
    const job = await queueFor(p);
    const expo = fakeExpo();
    await setPrice(p, 1000);
    expect((await sendPriceDropPush(job, expo)).status).toBe('no-drop');
    await setPrice(p, 800);
    expect((await sendPriceDropPush({ ...job, userId: String(new mongoose.Types.ObjectId()) }, expo)).status).toBe('no-user');
    await Wishlist.deleteMany({});
    expect((await sendPriceDropPush(job, expo)).status).toBe('no-longer-saved');
    expect(expo.calls).toHaveLength(0);
    expect(await AppInboxItem.countDocuments()).toBe(0);
  });

  it('the switch is off by default and stops both steps', async () => {
    expect(findFlagDef('customer-app', 'price-drop-alerts').defaultEnabled).toBe(false);
    const [p, u] = [await makeProduct(), await makeCustomer()];
    await saveItem(u, p);
    await setPrice(p, 800);
    const job = await queueFor(p);
    on = false;
    queued.length = 0;
    expect(await checkPriceDrop(String(p._id), { '': 1000 })).toEqual({ status: 'off' });
    expect(await sendPriceDropPush(job, fakeExpo())).toEqual({ status: 'off' });
    expect(queued).toHaveLength(0);
  });
});
