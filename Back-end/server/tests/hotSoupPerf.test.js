/**
 * Hot soup cost — the optimization pass's evidence.
 *
 * Seed: 1,000 open orders (2 lines each) + 6,000 items across four other sources
 * (2,000 tasks, 2,000 problems, 1,000 bank transfers, 1,000 payment requests),
 * all long late. 35 people.
 *
 * What production pays:
 *   - the hot-soup sweep every 5 minutes (steady state: nothing new to send)
 *   - "My hot soup" / the board, each time someone opens or refreshes the page
 *   - the order sweep's resolve walk, now that soup rows share its collection
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getSearchSyncQueue: () => mockQueue,
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const pushMock = {
  pushConfigured: () => true, publicKey: () => 'k', cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async () => 0, sendTest: async () => ({ sent: 1 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const { default: Order } = await import('../models/Order.js');
const { default: User } = await import('../models/User.js');
const { default: FollowUpDelay } = await import('../models/FollowUpDelay.js');
const { default: StaffProblem } = await import('../models/StaffProblem.js');
const { default: StaffTask } = await import('../models/StaffTask.js');
const { default: BankTransfer } = await import('../models/BankTransfer.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { buildIndexes } = await import('../scripts/create-followup-indexes.js');
const { runSoupSweep } = await import('../services/hotSoup/sweep.js');
const { mySoup, board } = await import('../services/hotSoup/board.js');
const { resetSoupSnapshot = () => {} } = await import('../services/hotSoup/items.js');

jest.setTimeout(900000);

const ist = (s) => new Date(`${s.replace(' ', 'T')}:00+05:30`);
const ENV = { HOTSOUP_MODE: 'shadow', FOLLOWUP_MODE: 'shadow', STAFF_HOLIDAYS: '' };
const NOW = ist('2026-11-27 12:00');
const oid = () => new mongoose.Types.ObjectId();

function countOps() {
  const ops = {};
  mongoose.set('debug', (coll, op) => { const k = `${coll}.${op}`; ops[k] = (ops[k] || 0) + 1; });
  return { ops, stop: () => mongoose.set('debug', false), total: () => Object.values(ops).reduce((a, b) => a + b, 0) };
}
const planOf = (e) => JSON.stringify(e.queryPlanner?.winningPlan ?? e);
const at = (i) => new Date(ist('2026-11-20 10:00').getTime() + i * 1000);

let staff; let admin;
// tests/setup.js wipes every collection after each test, so seeding and all
// three measurements live in ONE test.
async function seed() {
  await Promise.all([Order.syncIndexes(), StaffProblem.syncIndexes(), StaffTask.syncIndexes(), BankTransfer.syncIndexes(), PaymentRequest.syncIndexes()]);
  await buildIndexes({ apply: true, log: () => {} });
  const users = await User.insertMany(Array.from({ length: 34 }, (_, i) => ({
    name: `P${i}`, email: `perf${i}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role: 'staff',
    staff: { team: ['operations', 'sales', 'procurement', 'accounts'][i % 4], active: true, isHead: i < 4 },
  })));
  admin = await User.create({ name: 'Admin', email: 'perfadmin@autobacs.test', phone: '9000000001', passwordHash: 'x', role: 'admin' });
  staff = users[10];
  const who = (i) => users[i % users.length];
  await StaffProblem.collection.insertMany(Array.from({ length: 2000 }, (_, i) => ({ title: 'x', by: who(i)._id, team: who(i).staff.team, status: 'open', createdAt: at(i), updatedAt: at(i) })));
  await StaffTask.collection.insertMany(Array.from({ length: 2000 }, (_, i) => ({
    number: i, title: 't', status: 'todo', bucket: 'open', dueOn: '2026-11-21', assignee: who(i)._id, team: who(i).staff.team, createdBy: admin._id, createdAt: at(i), rank: i,
  })));
  await BankTransfer.collection.insertMany(Array.from({ length: 1000 }, (_, i) => ({ order: oid(), orderNumber: `#${i}`, amount: 1, reference: `U${i}`, referenceKey: `U${i}`, status: 'pending', active: true, createdAt: at(i) })));
  await PaymentRequest.collection.insertMany(Array.from({ length: 1000 }, (_, i) => ({ number: `PR-${i}`, kind: 'supplier', status: 'submitted', team: 'procurement', requestedBy: who(i)._id, amount: 1, createdAt: at(i) })));
  await Order.collection.insertMany(Array.from({ length: 1000 }, (_, i) => {
    const items = [0, 1].map(() => ({ _id: oid(), product: oid(), name: 'Part', price: 1000, quantity: 1 }));
    return {
      user: oid(), items, status: 'processing', paymentStatus: 'paid', subtotal: 2000, totalAmount: 2000,
      workflow: { enteredAt: at(i), open: true, lines: items.map((it) => ({ itemId: it._id, stock: 'pending' })), history: [{ at: at(i), action: 'entered' }] },
    };
  }));
  // First pass builds every row (backlog); the steady state is what is measured.
  let out;
  let passes = 0;
  do { out = await runSoupSweep({ now: NOW, env: ENV }); passes += 1; } while (out.truncated && passes < 6);
}

it('hot soup cost: sweep steady state, page views, resolve walk', async () => {
  await seed();
  // 1. The sweep at steady state: bounded round trips, no per-item writes.
  {
  const c = countOps();
  const t = Date.now();
  const out = await runSoupSweep({ now: new Date(NOW.getTime() + 5 * 60000), env: ENV });
  const ms = Date.now() - t;
  c.stop();
  // eslint-disable-next-line no-console
  console.log(`[soup-perf] sweep steady ${ms} ms · ops ${c.total()} ${JSON.stringify(c.ops)}`);
  expect(out.failed).toBe(0);
  expect(c.ops['followupdelays.findOneAndUpdate'] || 0).toBe(0);
  expect(c.ops['followupdelays.updateOne'] || 0).toBe(0);
  expect(ms).toBeLessThan(60000);
  }

  // 2. "My hot soup" and the board: cost of a page view.
  {
  resetSoupSnapshot();
  const views = [];
  for (const [label, fn] of [
    ['me (staff) #1', () => mySoup(staff, { now: NOW, env: ENV })],
    ['me (staff) #2', () => mySoup(staff, { now: NOW, env: ENV })],
    ['board (admin)', () => board(admin, {}, { now: NOW, env: ENV })],
    ['me (admin)', () => mySoup(admin, { now: NOW, env: ENV })],
  ]) {
    const c = countOps();
    const t = Date.now();
    const out = await fn();
    const ms = Date.now() - t;
    c.stop();
    views.push({ label, ms, ops: c.total(), items: out.items.length });
  }
  // eslint-disable-next-line no-console
  console.log(`[soup-perf] page views ${JSON.stringify(views)}`);
  // Within the snapshot's life, a repeat view reads only the person's own rows.
  expect(views[1].ops).toBeLessThanOrEqual(3);
  expect(views[2].ops).toBeLessThanOrEqual(3);
  expect(views[1].ms).toBeLessThan(2000);
  }

  // 3. The order sweep's resolve walk reads only order rows (index range per subject).
  {
  const coll = FollowUpDelay.collection;
  const orderRows = await coll.countDocuments({ open: true, subject: 'order' });
  const e = await coll.find({ open: true, subject: { $in: ['order', null] } }).sort({ open: 1, _id: 1 }).limit(200).explain('executionStats');
  const soup = await coll.find({ open: true, subject: 'problem' }).sort({ open: 1, _id: 1 }).limit(200).explain('executionStats');
  // eslint-disable-next-line no-console
  console.log(`[soup-perf] resolve walk: order rows ${orderRows} · docs examined for 200 order rows ${e.executionStats.totalDocsExamined} · for 200 problem rows ${soup.executionStats.totalDocsExamined} · ${planOf(e).includes('followup_subject_open') ? 'subject index' : 'open index'}`);
  expect(planOf(e)).not.toContain('COLLSCAN');
  expect(e.executionStats.totalDocsExamined).toBeLessThanOrEqual(201);
  expect(soup.executionStats.totalDocsExamined).toBeLessThanOrEqual(201);
  }
});
