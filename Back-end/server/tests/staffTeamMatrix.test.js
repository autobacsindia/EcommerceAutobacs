/**
 * Which team may read which staff list, signed in as a plain member of each team.
 *
 * The /team pages are gated only by "is staff"; a page opened by its address shows
 * nothing because THESE endpoints refuse the wrong team. That makes this table the
 * boundary for customers' bank details, phone numbers and salaries. If a change
 * here is intended, edit the table; if this test surprises you, a route opened up.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import { STAFF_TEAM_VALUES } from '../config/staff.js';

const PASSWORD = 'SecurePass123!';

/** path → the teams whose members may read it. Every other team, and any customer, gets 403. */
const ALLOWED = {
  '/staff/bank-transfers': ['sales', 'accounts'],
  '/staff/extra-charges': ['sales', 'accounts'],
  '/staff/extra-received': ['accounts', 'marketing'],
  '/staff/pay-later': ['accounts'],
  '/staff/customers': ['accounts'],
  '/staff/price-corrections': ['accounts'],
  '/staff/sales-type-checks': ['accounts'],
  '/staff/past-sales': ['sales', 'accounts'],
  '/staff/orders/paid': ['procurement', 'accounts', 'operations'],
  '/staff/returns': ['procurement', 'accounts', 'operations'],
  '/staff/work/supplier-changes/pending': ['procurement', 'accounts'],
  '/supplier-bills': ['procurement', 'accounts'],
  '/staff/delivery-fees': ['procurement'],
  '/staff/sales/orders': ['sales'],
  '/staff/sales/quotations': ['sales'],
  '/staff/sales-coupons': ['sales'],
  '/staff/qr-campaigns': ['marketing', 'sales'],
  '/staff/leads': ['sales'],
  '/staff/meta-leads': ['sales'],
  '/staff/sales-inbox': ['sales'],
  '/staff/checkout-rescue': ['sales'],
  '/staff/whatsapp-chats': ['sales'],
  '/staff/calls': ['sales'],
  '/staff/attribution/orders': ['marketing'],
  '/staff/attribution/sellers': ['marketing'],
  '/staff/gtm-metrics': [],
  '/client-errors': ['marketing', 'developer'],
  '/hr/employees': ['hr'],
};

async function signIn(role, staff) {
  const email = `${staff?.team || role}@autobacs.test`;
  await User.create({ name: 'Member', email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PASSWORD, 4) });
  const agent = request.agent(app);
  expect((await agent.post('/api/v1/auth/login').send({ email, password: PASSWORD })).status).toBe(200);
  return agent;
}

/** The paths this browser can read. Anything but 200 or 403 is a broken probe, not a pass. */
async function readable(agent) {
  const open = [];
  for (const path of Object.keys(ALLOWED)) {
    const { status } = await agent.get(`/api/v1${path}`);
    if (status === 200) open.push(path);
    else expect([path, status]).toEqual([path, 403]);
  }
  return open;
}

describe('staff lists by team', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterEach(async () => { await dbHandler.clearDatabase(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    cronService?.shutdown?.();
    adaptiveThrottlingService?.shutdown?.();
  });

  it.each(STAFF_TEAM_VALUES)('a %s member reads only their own team\'s lists', async (team) => {
    const agent = await signIn('staff', { team, isHead: false, active: true });
    expect(await readable(agent)).toEqual(Object.keys(ALLOWED).filter((path) => ALLOWED[path].includes(team)));
  });

  it('a customer reads none of them', async () => {
    expect(await readable(await signIn('customer'))).toEqual([]);
  });
});
