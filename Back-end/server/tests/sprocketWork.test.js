/**
 * Sprocket's team_work tool (services/sprocket/workTools.js) against the REAL
 * panel services on an in-memory Mongo: each list is read as the person, so
 * the panel's own role checks decide. What must hold:
 *   - each team gets its own lists; another team's list → notAllowed, never data
 *   - the site-errors route guard (service trusts `access`) is repeated here
 *   - empty lists are a count of 0, not an error
 *   - rows carry a ref to the panel page, never a phone or email
 */
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const pushMock = {
  pushConfigured: () => false, publicKey: () => null, cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async () => 0, sendTest: async () => ({ sent: 0 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: ClientError } = await import('../models/ClientError.js');
const { runTool, RefBook, toolsFor, validateInput } = await import('../services/sprocket/tools.js');
const { orderHref } = await import('../services/sprocket/workTools.js');

let n = 0;
async function user(name, staff, role = 'staff') {
  n += 1;
  const u = await User.create({
    name, email: `w${n}@autobacs.test`, phone: '9876543210', passwordHash: 'x', role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  return User.findById(u._id).lean();
}
async function ask(u, input) {
  const refs = new RefBook();
  const r = await runTool('team_work', input, { user: u, refs, now: new Date() });
  return { ...JSON.parse(r.content), raw: r.content, refs };
}

let admin; let seller; let accounts; let procurement; let operations; let developer; let marketing;

beforeAll(async () => { await dbHandler.connect(); });
afterAll(async () => { await dbHandler.closeDatabase(); });
beforeEach(async () => {
  await dbHandler.clearDatabase();
  admin = await user('Owner', null, 'admin');
  seller = await user('Sana Seller', { team: 'sales', subRole: 'lead' });
  accounts = await user('Arun Accounts', { team: 'accounts' });
  procurement = await user('Priya Proc', { team: 'procurement' });
  operations = await user('Omkar Ops', { team: 'operations' });
  developer = await user('Dev Dev', { team: 'developer' });
  marketing = await user('Mia Marketing', { team: 'marketing' });
});

describe('each team gets its own lists', () => {
  const cases = [
    ['seller', 'quotations'], ['seller', 'sales_orders'], ['seller', 'bank_transfers'], ['seller', 'roav_points'],
    ['accounts', 'bank_transfers'], ['accounts', 'pay_later'], ['accounts', 'refunds'], ['accounts', 'gst_invoices'],
    ['procurement', 'procurement'], ['procurement', 'supplier_enquiries'], ['procurement', 'deliveries'],
    ['operations', 'deliveries'], ['operations', 'returns'],
    ['developer', 'site_errors'],
    ['admin', 'quotations'], ['admin', 'refunds'], ['admin', 'gst_invoices'],
  ];
  it.each(cases)('%s → %s: allowed, empty is zero', async (who, list) => {
    const u = { admin, seller, accounts, procurement, operations, developer }[who];
    const r = await ask(u, { list });
    expect(r.notAllowed).toBeUndefined();
    expect(r.badInput).toBeUndefined();
    if (list === 'returns') expect(Array.isArray(r.queues)).toBe(true);
    else if (list === 'roav_points') expect(r.points).toBe(0);
    else expect(r.count).toBe(0);
  });
});

describe("another team's list is refused, not leaked", () => {
  const cases = [
    ['accounts', 'quotations'], ['operations', 'sales_orders'], ['developer', 'bank_transfers'],
    ['seller', 'pay_later'], ['seller', 'refunds'], ['seller', 'gst_invoices'], ['seller', 'procurement'],
    ['accounts', 'supplier_enquiries'], ['marketing', 'deliveries'], ['accounts', 'site_errors'], ['seller', 'site_errors'],
    ['admin', 'sales_orders'],
  ];
  it.each(cases)('%s → %s', async (who, list) => {
    const u = { admin, seller, accounts, operations, developer, marketing }[who];
    const r = await ask(u, { list });
    expect(r.notAllowed).toBe(true);
    expect(r.items).toBeUndefined();
  });
});

describe('rows', () => {
  it('site errors: developer sees open errors with a ref; marketing only payment/checkout', async () => {
    const base = { firstSeenAt: new Date(), lastSeenAt: new Date(), expireAt: new Date(Date.now() + 86400000), count: 3, status: 'open' };
    await ClientError.create({ ...base, signature: 'a', feature: 'payment', step: 'open', message: 'Razorpay failed to load' });
    await ClientError.create({ ...base, signature: 'b', feature: 'script', message: 'x is undefined' });
    const d = await ask(developer, { list: 'site_errors' });
    expect(d.count).toBe(2);
    expect(d.ref).toBeTruthy();
    expect(d.items.every((e) => e.message && e.timesSeen === 3)).toBe(true);
    const m = await ask(marketing, { list: 'site_errors' });
    expect(m.items.map((e) => e.message)).toEqual(['Razorpay failed to load']);
  });

  it('an unknown list or junk field never runs', () => {
    expect(validateInput('team_work', { list: 'salaries' })).toBeNull();
    expect(validateInput('team_work', { list: 'quotations', sql: 'x' })).toBeNull();
    expect(validateInput('team_work', { list: 'quotations', status: 'open' })).not.toBeNull();
  });

  it('nothing carries a phone number', async () => {
    const r = await ask(seller, { list: 'quotations' });
    expect(r.raw).not.toMatch(/9876543210/);
  });
});

describe('links and tools', () => {
  it('order links follow the viewer, like the panel', () => {
    const id = new mongoose.Types.ObjectId().toString();
    expect(orderHref(admin, id)).toBe(`/admin/orders/${id}`);
    expect(orderHref(seller, id)).toBe(`/team/sales/orders/${id}`);
    expect(orderHref(accounts, id)).toBe(`/team/orders/${id}`);
    expect(orderHref(marketing, id)).toBe(`/team/marketing/orders/${id}`);
  });
  it('every staff member is offered team_work', () => {
    for (const u of [admin, seller, accounts, procurement, operations, developer, marketing]) {
      expect(toolsFor(u).map((t) => t.name)).toContain('team_work');
    }
  });
});
