/**
 * Alerts that used to reach only the website now reach the RV Workspace app too:
 * discount approvals, new Carkart requests, training given. Same people as the web
 * pop-up, once per event, nothing private on the lock screen, and a push that fails
 * never fails the action.
 */
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const web = [];
jest.unstable_mockModule('../services/pushService.js', () => ({
  pushConfigured: () => false,
  sendToUsers: async (to, message) => { web.push({ to: to.map((r) => String(r.userId)).sort(), message }); return to.length; },
}));
const pushed = [];
let expoDown = false;
jest.unstable_mockModule('../services/hr/notify/expoPush.js', () => ({
  EXPO_TOKEN_RE: /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/,
  EXPO_PUSH_URL: 'https://exp.host/--/api/v2/push/send',
  ExpoTransportError: class extends Error {},
  getExpoReceipts: async () => ({}),
  sendExpoPush: async (messages) => {
    if (expoDown) throw new Error('Expo is down');
    pushed.push(...messages);
    return messages.map(() => ({ ok: true, id: 't' }));
  },
}));

const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Product } = await import('../models/Product.js');
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: StaffLesson } = await import('../models/StaffLesson.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { default: WorkspacePushDevice } = await import('../models/WorkspacePushDevice.js');
const { StaffTrainingAssignment } = await import('../models/StaffTraining.js');
const quotes = await import('../services/salesQuotationService.js');
const approvals = await import('../services/quotationApprovalService.js');
const partner = await import('../services/partnerQuotationService.js');
const cart = await import('../services/supplierPortal/shop/cart.js');
const training = await import('../services/staffTrainingService.js');

const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
const ADDRESS = { houseNumber: 'Shop 4B', addressLine1: 'MG Road, Edappally', city: 'Kochi', state: 'Kerala', postalCode: '682024' };
const CUSTOMER = { name: 'Rohit Shah', email: 'rohit.pg@example.com', phone: '9820917286' };

let n = 0;
/** A person with a phone signed in to RV Workspace. */
async function person(name, staff) {
  n += 1;
  const user = await User.create({
    name, email: `pg${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x',
    ...(staff ? { role: 'staff', staff: { active: true, isHead: false, ...staff } } : { role: 'admin' }),
  });
  await WorkspacePushDevice.create({ user: user._id, token: tokenOf(user), platform: 'android' });
  return user;
}
const tokenOf = (u) => `ExponentPushToken[${u._id}]`;
const product = () => {
  n += 1;
  return Product.create({ name: `Bumper ${n}`, slug: `pg-${n}`, sku: `PG-${n}`, description: 'x'.repeat(30), price: 1000, stock: 'in', isActive: true, tradePricing: { price: 950, breaks: [] } });
};
/** The phone send is not awaited by the action: wait for `count` lines, then let it finish. */
async function lines(kind, count) {
  let rows = [];
  for (let i = 0; i < 200; i += 1) {
    rows = await WorkspaceNotification.find({ kind }).lean();
    if (rows.length >= count) break;
    await new Promise((r) => { setTimeout(r, 25); });
  }
  await new Promise((r) => { setTimeout(r, 150); });
  return WorkspaceNotification.find({ kind }).lean();
}
const usersOf = (rows) => rows.map((r) => String(r.user)).sort();
const ids = (...people) => people.map((p) => String(p._id)).sort();
const pushesOf = (kind) => pushed.filter((m) => m.data.kind === kind);

beforeAll(async () => { await dbHandler.connect(); await WorkspaceNotification.init(); await StaffTrainingAssignment.init(); });
beforeEach(() => { pushed.length = 0; web.length = 0; expoDown = false; });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('discount approvals', () => {
  let seller; let head; let admin; let quote;
  beforeEach(async () => {
    seller = await person('Asha', { team: 'sales' });
    head = await person('Vikram', { team: 'sales', isHead: true });
    admin = await person('Owner');
    await person('Other seller', { team: 'sales' });
    const p = await product();
    quote = await quotes.createQuotation(seller, {
      customer: CUSTOMER, shippingAddress: ADDRESS, items: [{ product: String(p._id), quantity: 1, offerPrice: 800 }],
    }, req);
  });

  it('the approvers get one push that opens the quotation, with nothing private in it', async () => {
    await Promise.all([1, 2].map(() => approvals.requestApproval(seller, quote.id, { reason: 'Rohit Shah buys ₹90,000 a month' }, req)));
    const rows = await lines('discount_requested', 2);

    expect(usersOf(rows)).toEqual(ids(head, admin));
    expect(web[0].to).toEqual(ids(head, admin));
    expect(pushesOf('discount_requested').map((m) => m.to).sort()).toEqual([tokenOf(head), tokenOf(admin)].sort());
    for (const m of pushesOf('discount_requested')) {
      expect(m.data.path).toBe(`/quotations/${quote.id}`);
      expect(`${m.title} ${m.body}`).toMatch(/20%.*Asha/);
      expect(`${m.title} ${m.body}`).not.toMatch(/Rohit|₹|9820917286/);
    }
  });

  it('the seller hears the decision once, and asking again after a rejection is a new event', async () => {
    await approvals.requestApproval(seller, quote.id, { reason: 'Fleet' }, req);
    await approvals.decideApproval(head, quote.id, { decision: 'reject', note: 'Too low for Rohit' }, req);
    await approvals.decideApproval(head, quote.id, { decision: 'reject', note: 'Too low for Rohit' }, req);
    const rows = await lines('discount_decided', 1);
    expect(usersOf(rows)).toEqual(ids(seller));
    expect(rows[0]).toMatchObject({ path: `/quotations/${quote.id}`, body: 'Vikram rejected 20% off' });
    expect(pushesOf('discount_decided')).toHaveLength(1);

    await approvals.requestApproval(seller, quote.id, { reason: 'Ten cars now' }, req);
    expect(await lines('discount_requested', 4)).toHaveLength(4);
  });

  it('a push that fails never fails the request', async () => {
    expoDown = true;
    const res = await approvals.requestApproval(seller, quote.id, { reason: 'Fleet' }, req);
    expect(res.approval.state).toBe('pending');
    expect(await lines('discount_requested', 2)).toHaveLength(2);
    expect(pushed).toHaveLength(0);
  });
});

it('a new Carkart request reaches every seller once, without the buyer or the amount', async () => {
  const sellers = [await person('Asha', { team: 'sales' }), await person('Biju', { team: 'sales' })];
  await person('Store', { team: 'operations' });
  const account = await SupplierAccount.create({
    email: 'pg@example.test', emailKey: 'pg@example.test', passwordHash: 'x'.repeat(60), companyName: 'Kerala Spares', contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), roles: { warehouse: false, buyer: true }, gstin: '27AAPFU0939F1ZV',
  });
  const p = await product();
  await cart.setItem(account._id, { productId: String(p._id), quantity: 2 });
  const body = { clientKey: 'key-phone-gap', shippingAddress: ADDRESS };
  const first = await partner.sendOrder(account._id, body, req);
  expect((await partner.sendOrder(account._id, body, req)).replayed).toBe(true);

  const rows = await lines('carkart_request', 2);
  expect(usersOf(rows)).toEqual(ids(...sellers));
  expect(web.find((w) => w.message.title === 'New Carkart order request').to).toEqual(ids(...sellers));
  expect(pushesOf('carkart_request')).toHaveLength(2);
  expect(rows[0]).toMatchObject({ title: 'New Carkart order request', body: '1 product. Open it to take the request.', path: `/quotations/${first.quote.id}` });
});

it('training given reaches the person and the buddy, and opens that training', async () => {
  const head = await person('Head', { team: 'procurement', isHead: true });
  const joiner = await person('Joiner', { team: 'procurement' });
  const buddy = await person('Buddy', { team: 'procurement' });
  const lesson = await StaffLesson.create({ audience: 'procurement', owner: head._id, createdBy: head._id, lastCheckedAt: new Date(), title: 'Raise a PO' });
  const path = await training.createPath(head, {
    title: 'Procurement executive', team: 'procurement', items: [{ stage: 'day1', lessonId: String(lesson._id) }],
    questions: [{ type: 'choice', text: 'Q1', options: ['Yes', 'No'], correct: 0 }],
  }, req);
  const input = { userId: String(joiner._id), buddyId: String(buddy._id) };
  const a = await training.assign(head, path.id, input, req);
  await expect(training.assign(head, path.id, input, req)).rejects.toMatchObject({ statusCode: 409 });

  const rows = await lines('training_assigned', 2);
  expect(usersOf(rows)).toEqual(ids(joiner, buddy));
  expect(pushesOf('training_assigned')).toHaveLength(2);
  expect(rows.every((r) => r.path === `/training/${a.id}`)).toBe(true);
  expect(rows.find((r) => String(r.user) === String(joiner._id))).toMatchObject({ title: 'You have new training', body: 'Procurement executive' });
  expect(rows.find((r) => String(r.user) === String(buddy._id)).title).toBe("You are Joiner's buddy");
});
