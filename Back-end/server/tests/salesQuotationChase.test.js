/**
 * "Quotes to chase" and quotation auto-expiry (services/salesQuotationService.js:
 * listQuotesToChase, expireStaleQuotations), against a real in-memory Mongo.
 *
 * What must hold:
 *   - the list holds only open, still-valid, unexpired quotations nobody touched
 *     for CHASE_AFTER_DAYS — never accepted (won / converted), cancelled (lost),
 *     expired, recently touched, parked on hold, or waiting on a discount decision
 *   - a seller sees their own; the GTM head (and an admin) the whole team
 *   - oldest-untouched first, keyset pages with no row lost or repeated
 *   - the expiry job stamps each open, past-date quotation once, never an accepted
 *     or cancelled one, and does not count as seller activity
 *   - an edit revives an expired quotation
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue,
  getOrderQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue,
  enqueueNotification: () => {},
  closeQueues: () => Promise.resolve(),
}));
jest.unstable_mockModule('../services/razorpayService.js', () => ({
  default: {
    createPaymentLink: async () => ({ id: 'plink_x', shortUrl: 'https://rzp.io/i/x' }),
    cancelPaymentLink: async (id) => ({ id, status: 'cancelled' }),
    fetchPaymentLinkStatus: async () => ({ status: 'created' }),
  },
}));

const { default: User } = await import('../models/User.js');
const { default: SalesQuotation } = await import('../models/SalesQuotation.js');
const quotes = await import('../services/salesQuotationService.js');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-19T06:00:00.000Z'); // 11:30 IST
const daysAgo = (d) => new Date(NOW.getTime() - d * DAY);
const daysAhead = (d) => new Date(NOW.getTime() + d * DAY);
const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };

let n = 0;
const makeStaff = (team, { isHead = false, name } = {}) => {
  n += 1;
  return User.create({
    name: name || `${team} ${n}`, email: `chase${n}@autobacs.test`, phone: '9000000001',
    passwordHash: 'x', role: 'staff', staff: { team, isHead, active: true },
  });
};

/**
 * A quotation written straight to the collection, so createdAt / updatedAt are
 * exactly what the test says (Mongoose would stamp "now").
 */
async function seedQuote(seller, over = {}) {
  n += 1;
  const _id = new mongoose.Types.ObjectId();
  const doc = {
    _id,
    number: `QT-CH${String(n).padStart(6, '0')}`,
    version: 1,
    status: 'open',
    customer: { name: `Customer ${n}`, email: '', phone: '9820917286' },
    shippingAddress: { fullName: 'C', phone: '9820917286', addressLine1: 'x', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    items: [{ _id: new mongoose.Types.ObjectId(), custom: true, name: 'Labour', quantity: 1, price: 18500 }],
    subtotal: 18500,
    totalAmount: 18500,
    salesUser: seller._id,
    validUntil: daysAhead(3),
    revisions: [],
    order: null,
    createdAt: daysAgo(4),
    updatedAt: daysAgo(4),
    ...over,
  };
  await SalesQuotation.collection.insertOne(doc);
  return String(_id);
}

const ids = (res) => res.quotes.map((q) => q.id);

beforeEach(async () => {
  await SalesQuotation.deleteMany({});
});

describe('what makes it onto the chase list', () => {
  it('lists an open, valid quotation untouched for the threshold, and nothing that is won, lost, expired or recent', async () => {
    const rep = await makeStaff('sales', { name: 'Asha' });
    const due = await seedQuote(rep);
    // Exactly at the threshold counts: "nothing done for 2 days".
    const atEdge = await seedQuote(rep, { updatedAt: daysAgo(quotes.CHASE_AFTER_DAYS), createdAt: daysAgo(3) });
    await seedQuote(rep, { status: 'accepted', order: new mongoose.Types.ObjectId() }); // won → an order
    await seedQuote(rep, { status: 'cancelled', cancelledAt: daysAgo(3) }); // lost
    await seedQuote(rep, { validUntil: daysAgo(1) }); // past its date, job not run yet
    await seedQuote(rep, { validUntil: daysAhead(1), expiredAt: daysAgo(1) }); // stamped expired
    await seedQuote(rep, { createdAt: daysAgo(5), updatedAt: daysAgo(1) }); // touched yesterday
    await seedQuote(rep, { createdAt: daysAgo(0.5), updatedAt: daysAgo(0.5) }); // sent this morning
    await seedQuote(rep, { hold: { since: daysAgo(4), until: daysAhead(2), note: 'thinking' } }); // parked
    await seedQuote(rep, { hold: { since: daysAgo(4), until: daysAgo(1), note: 'call back' } }); // follow-up was yesterday
    await seedQuote(rep, {
      discountApproval: {
        status: 'pending', priceKey: 'k', version: 1, percent: 15, totalAmount: 18500, reason: 'r',
        requestedBy: rep._id, requestedAt: daysAgo(4),
      },
    }); // waiting on the head, not the seller

    const res = await quotes.listQuotesToChase(rep, {}, NOW);
    expect(ids(res).sort()).toEqual([due, atEdge].sort());
    expect(res.chaseAfterDays).toBe(2);
    expect(res.scope).toBe('mine');
  });

  it('brings a held quotation back once its follow-up date is the threshold old', async () => {
    const rep = await makeStaff('sales');
    const back = await seedQuote(rep, { createdAt: daysAgo(9), updatedAt: daysAgo(8), hold: { since: daysAgo(8), until: daysAgo(3) } });
    const res = await quotes.listQuotesToChase(rep, {}, NOW);
    expect(ids(res)).toEqual([back]);
    // Idle is counted from the follow-up date, not from when it was parked.
    expect(res.quotes[0]).toMatchObject({ daysIdle: 3, daysSinceSent: 9 });
  });

  it('shapes a row with what the seller needs to call: customer, ₹ total, days since sent, link id', async () => {
    const rep = await makeStaff('sales', { name: 'Asha' });
    const id = await seedQuote(rep, { customer: { name: 'Rahul Menon', phone: '9846000000', email: '' }, totalAmount: 42300, createdAt: daysAgo(5), updatedAt: daysAgo(3) });
    const [row] = (await quotes.listQuotesToChase(rep, {}, NOW)).quotes;
    expect(row).toMatchObject({
      id, customer: { name: 'Rahul Menon', phone: '9846000000' }, totalAmount: 42300,
      daysSinceSent: 5, daysIdle: 3, salesPerson: 'Asha',
    });
    expect(row.number).toMatch(/^QT-/);
  });
});

describe('who sees what', () => {
  it('a seller sees only their own; the GTM head and an admin see the team, and may narrow to one seller', async () => {
    const asha = await makeStaff('sales');
    const vijay = await makeStaff('sales');
    const head = await makeStaff('sales', { isHead: true });
    const admin = await User.create({ name: 'Admin', email: `chase-admin${n}@autobacs.test`, phone: '9000000002', passwordHash: 'x', role: 'admin' });
    const a = await seedQuote(asha);
    const v = await seedQuote(vijay);

    expect(ids(await quotes.listQuotesToChase(asha, {}, NOW))).toEqual([a]);
    // A seller's ?seller= is ignored, never a way into someone else's list.
    expect(ids(await quotes.listQuotesToChase(asha, { seller: String(vijay._id) }, NOW))).toEqual([a]);

    const team = await quotes.listQuotesToChase(head, {}, NOW);
    expect(ids(team).sort()).toEqual([a, v].sort());
    expect(team.scope).toBe('team');
    expect(ids(await quotes.listQuotesToChase(head, { seller: String(vijay._id) }, NOW))).toEqual([v]);
    expect(ids(await quotes.listQuotesToChase(admin, {}, NOW)).sort()).toEqual([a, v].sort());
  });

  it('refuses staff who do not sell', async () => {
    const ops = await makeStaff('operations');
    await expect(quotes.listQuotesToChase(ops, {}, NOW)).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('order and pages', () => {
  it('puts the longest-untouched first and pages through every row once, ties included', async () => {
    const rep = await makeStaff('sales');
    const want = [];
    // 30 rows (page size 25), with three sharing each idle time so the _id
    // tie-break is exercised across the page boundary.
    for (let i = 0; i < 30; i += 1) {
      const idle = 30 - Math.floor(i / 3);
      want.push(await seedQuote(rep, { createdAt: daysAgo(idle + 1), updatedAt: daysAgo(idle) }));
    }
    const first = await quotes.listQuotesToChase(rep, {}, NOW);
    expect(first.quotes).toHaveLength(25);
    expect(first.nextCursor).toBeTruthy();
    expect(first.summary).toMatchObject({ count: 30 });
    const idles = first.quotes.map((q) => q.daysIdle);
    expect(idles).toEqual([...idles].sort((x, y) => y - x));

    const second = await quotes.listQuotesToChase(rep, { cursor: first.nextCursor }, NOW);
    expect(second.quotes).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    const all = [...ids(first), ...ids(second)];
    expect(new Set(all).size).toBe(30);
    expect(all.sort()).toEqual([...want].sort());
  });

  it('exactly one full page has no next cursor; an empty list is a clean empty page', async () => {
    const rep = await makeStaff('sales');
    expect(await quotes.listQuotesToChase(rep, {}, NOW)).toMatchObject({ quotes: [], nextCursor: null });
    for (let i = 0; i < 25; i += 1) {
      await seedQuote(rep, { updatedAt: daysAgo(3 + i) });
    }
    const page = await quotes.listQuotesToChase(rep, {}, NOW);
    expect(page.quotes).toHaveLength(25);
    expect(page.nextCursor).toBeNull();
  });
});

describe('auto-expiry', () => {
  it('stamps open quotations past their date once, and never touches won or lost ones', async () => {
    const rep = await makeStaff('sales');
    const stale = await seedQuote(rep, { validUntil: daysAgo(1) });
    const live = await seedQuote(rep, { validUntil: daysAhead(1) });
    const won = await seedQuote(rep, { status: 'accepted', order: new mongoose.Types.ObjectId(), validUntil: daysAgo(5) });
    const lost = await seedQuote(rep, { status: 'cancelled', validUntil: daysAgo(5) });

    expect(await quotes.expireStaleQuotations(NOW)).toEqual({ expired: 1 });
    const later = new Date(NOW.getTime() + 2 * DAY);
    // Second run (and a run a day later): nothing more to do, the first stamp kept.
    expect(await quotes.expireStaleQuotations(NOW)).toEqual({ expired: 0 });
    expect(await quotes.expireStaleQuotations(later)).toEqual({ expired: 1 }); // `live` has now passed its date

    const byId = Object.fromEntries((await SalesQuotation.find({}).lean()).map((q) => [String(q._id), q]));
    expect(byId[stale]).toMatchObject({ status: 'open', expiredAt: NOW });
    expect(byId[live].expiredAt).toEqual(later);
    expect(byId[won].expiredAt).toBeUndefined();
    expect(byId[won].status).toBe('accepted');
    expect(byId[lost].expiredAt).toBeUndefined();
    expect(byId[lost].status).toBe('cancelled');
  });

  it('does not count as activity: updatedAt is left alone', async () => {
    const rep = await makeStaff('sales');
    const id = await seedQuote(rep, { validUntil: daysAgo(1), updatedAt: daysAgo(6) });
    await quotes.expireStaleQuotations(NOW);
    const q = await SalesQuotation.findById(id).lean();
    expect(q.updatedAt).toEqual(daysAgo(6));
  });

  it('an edit revives an expired quotation: new date, stamp cleared, back on nobody\'s chase list until it goes quiet', async () => {
    const rep = await makeStaff('sales');
    const created = await quotes.createQuotation(rep, {
      customer: { name: 'Big Build', email: '', phone: '9820917286' },
      shippingAddress: { houseNumber: '4B', addressLine1: 'Suman Heights', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
      items: [{ custom: true, name: 'Labour', quantity: 1, price: 900 }],
    }, req);
    await SalesQuotation.updateOne({ _id: created.id }, { $set: { validUntil: daysAgo(1), expiredAt: daysAgo(1) } }, { timestamps: false });
    expect((await quotes.getQuotation(rep, created.id)).status).toBe('expired');

    const edited = await quotes.updateQuotation(rep, created.id, {
      customer: { name: 'Big Build', email: '', phone: '9820917286' },
      shippingAddress: { houseNumber: '4B', addressLine1: 'Suman Heights', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
      items: [{ custom: true, name: 'Labour', quantity: 1, price: 800 }],
    }, req);
    expect(edited).toMatchObject({ status: 'open', expiredAt: null, version: 2 });
    expect((await SalesQuotation.findById(created.id).lean()).expiredAt).toBeUndefined();
  });
});
