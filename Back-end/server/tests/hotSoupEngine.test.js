/**
 * Hot soup — every department's waiting work on the order follow-up ladder
 * (services/hotSoup/*), against an in-memory Mongo. Time moves by passing `now`;
 * push is mocked, nothing real is ever sent.
 *
 * What must hold:
 *   - every source answers the adapter contract (key, owner, team, enteredAt,
 *     deadline, links) and maps its statuses to the right holder and limit
 *   - the ladder: each level once per cycle, across repeated and parallel sweeps;
 *     shadow records and sends nothing; a source with its own alerts (tasks) is
 *     recorded and never alerted
 *   - the order sweep and the hot-soup sweep never resolve each other's rows
 *   - a source walk is bounded; a truncated walk resolves nothing it did not read
 *   - the 17:30 summary: once per person per day, skipped on days off and
 *     holidays, nothing written or sent in shadow, never to an admin
 *   - nobody to hold it → the team's members → Unassigned; never an admin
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
const pushes = [];
const pushMock = {
  pushConfigured: () => true, publicKey: () => 'k', cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}),
  sendToUsers: async (recipients, message) => { pushes.push({ to: recipients.map((r) => String(r.userId)), urls: recipients.map((r) => r.url), ...message }); return recipients.length; },
  sendTest: async () => ({ sent: 1 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const { default: User } = await import('../models/User.js');
const { default: FollowUpDelay } = await import('../models/FollowUpDelay.js');
const { default: StaffTaskInbox } = await import('../models/StaffTaskInbox.js');
const { default: StaffProblem } = await import('../models/StaffProblem.js');
const { default: BankTransfer } = await import('../models/BankTransfer.js');
const { default: StaffTask } = await import('../models/StaffTask.js');
const { buildIndexes } = await import('../scripts/create-followup-indexes.js');
const { loadHotSoupConfig, SOUP_STAGE_LABELS, heatOf } = await import('../config/hotSoup.js');
const sources = await import('../services/hotSoup/sources.js');
const { runSoupSweep } = await import('../services/hotSoup/sweep.js');
const { runSoupSummary, heatWords } = await import('../services/hotSoup/summary.js');
const { collectOpenItems, percentUsed } = await import('../services/hotSoup/items.js');
const { runFollowUpSweep } = await import('../services/followUp/sweep.js');
const { loadPeople } = await import('../services/followUp/people.js');

const ist = (s) => new Date(`${s.replace(' ', 'T')}:00+05:30`); // 2026-11-23 is a Monday
const LIVE = Object.freeze({ HOTSOUP_MODE: 'live', FOLLOWUP_MODE: 'live', STAFF_HOLIDAYS: '' });
const SHADOW = Object.freeze({ HOTSOUP_MODE: 'shadow', FOLLOWUP_MODE: 'shadow', STAFF_HOLIDAYS: '' });
const CFG = loadHotSoupConfig(LIVE);
const oid = () => new mongoose.Types.ObjectId();
const rows = () => FollowUpDelay.find({}).sort({ _id: 1 }).lean();
const levelsOf = (row) => row.levelsReached.map((l) => l.level);

let n = 0;
const person = (team, { isHead = false, role = 'staff', active = true } = {}) => User.create({
  name: `${team} ${++n}`, email: `soup${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role,
  ...(role === 'staff' ? { staff: { team, isHead, active } } : {}),
});
const problem = (by, at, extra = {}) => StaffProblem.collection.insertOne({
  title: 'Printer jams on labels', by: by._id, team: by.staff.team, status: 'open', createdAt: ist(at), updatedAt: ist(at), ...extra,
});
const transfer = (at, extra = {}) => BankTransfer.collection.insertOne({
  order: oid(), orderNumber: '#1001', amount: 5000, reference: 'UTR1', status: 'pending', active: true, createdAt: ist(at), updatedAt: ist(at), ...extra,
});

beforeAll(async () => {
  await FollowUpDelay.init();
  await buildIndexes({ apply: true, log: () => {} });
});
beforeEach(() => { pushes.length = 0; });

// ── The adapter contract ───────────────────────────────────────────────────

describe('every source answers the adapter contract', () => {
  const u1 = oid(); const u2 = oid();
  const at = ist('2026-11-23 10:00');
  const FIXTURES = {
    task: [{ _id: oid(), number: 42, title: 'Fit LED', dueOn: '2026-11-24', dueTime: null, assignees: [{ user: u1 }, { user: u2 }], assignee: u1, team: 'operations', createdAt: at }],
    meta_lead: [{ _id: oid(), name: 'Anu', followingUpBy: u1, followingUpAt: at, nextFollowUpAt: ist('2026-11-23 11:00') }],
    lead: [{ _id: oid(), name: 'Joby', status: 'new', assignedRep: null, createdAt: at }],
    quotation: [{ _id: oid(), number: 'Q-1042', customer: { name: 'Biju' }, salesUser: u1, discountApproval: { status: 'pending', requestedAt: at }, createdAt: at }],
    payment_request: [{ _id: oid(), number: 'PR-7', kind: 'supplier', status: 'submitted', amount: 1200, team: 'procurement', createdAt: at }],
    bank_transfer: [{ _id: oid(), orderNumber: '#9', amount: 100, reference: 'U', createdAt: at }],
    extra_charge: [{ _id: oid(), orderNumber: '#9', sequence: 1, amount: 400, status: 'awaiting_accounts', createdAt: at }],
    return: [{ _id: oid(), status: 'pending', createdAt: at, timeline: [] }],
    supplier_return: [{ _id: oid(), createdAt: at, supplierClaims: [{ _id: oid(), status: 'open', supplierName: 'Auto Connections', openedAt: at }] }],
    leave: [{ _id: oid(), number: 'LV-0007', status: 'pending_head', approver: u1, createdAt: at }],
    enquiry: [{ _id: oid(), ref: 'ENQ-5', status: 'sent', createdBy: u1, createdAt: at }],
    problem: [{ _id: oid(), title: 'Printer', by: u1, team: 'operations', createdAt: at }],
    gst_invoice: [{ _id: oid(), status: 'shipped', createdAt: at, statusHistory: [{ status: 'shipped', timestamp: at }] }],
    life_cycle: [{ _id: oid(), createdAt: at, source: 'web', status: 'processing', paymentStatus: 'paid', paidAt: at, workflow: { enteredAt: at }, record: null }],
    order_feedback: [{ _id: oid(), call: { handoverDate: '2020-01-06' }, installer: null, order: { orderNumber: 'AB12CD34', status: 'delivered', paymentStatus: 'paid', paidAt: at, workflow: { enteredAt: at } } }],
    order_installer: [{ _id: oid(), neededAt: at, history: [], order: { orderNumber: 'AB12CD34', status: 'processing', paymentStatus: 'paid', paidAt: at, workflow: { enteredAt: at } } }],
  };

  it.each(sources.SOUP_SOURCE_LIST.map((s) => [s.subject, s]))('%s', (subject, source) => {
    for (const fn of ['page', 'cursor', 'steps', 'refOf', 'rowRef', 'rowFields']) expect(typeof source[fn]).toBe('function');
    expect(['ladder', 'external']).toContain(source.alerts);
    const doc = FIXTURES[subject][0];
    const steps = source.steps(doc, CFG, at);
    expect(steps.length).toBeGreaterThan(0);
    for (const s of steps) {
      expect(s.key.startsWith(`${subject}:${doc._id}:`)).toBe(true);
      expect(s.key.length).toBeLessThanOrEqual(160);
      expect(SOUP_STAGE_LABELS[s.stage]).toBeTruthy();
      expect(typeof s.team).toBe('string');
      expect(s.dueAt.getTime()).toBeGreaterThanOrEqual(s.enteredAt.getTime());
      expect(s.remindAt.getTime()).toBeLessThanOrEqual(s.dueAt.getTime());
      expect(s.hrefAdmin.startsWith('/')).toBe(true);
      expect(s.hrefTeam.startsWith('/')).toBe(true);
      const fields = source.rowFields(s, doc);
      expect(fields).toMatchObject({ subject, ref: doc._id });
      expect(String(source.rowRef(fields))).toBe(String(doc._id));
    }
    // Same doc, same moment → the same keys (a key is the step, forever).
    expect(source.steps(doc, CFG, at).map((s) => s.key)).toEqual(steps.map((s) => s.key));
  });

  it('maps each status to the right holder and limit', () => {
    const s = (src, doc, now = at) => src.steps(doc, CFG, now);
    // Leads: the link opens that exact lead, not the whole list.
    const meta = FIXTURES.meta_lead[0];
    expect(s(sources.metaLeadSource, meta)[0]).toMatchObject({ hrefTeam: `/team/meta-leads?open=${meta._id}`, hrefAdmin: `/admin/meta-leads?open=${meta._id}` });
    const web = FIXTURES.lead[0];
    expect(s(sources.leadSource, web)[0]).toMatchObject({ hrefTeam: `/team/leads?open=${web._id}`, hrefAdmin: `/admin/leads/${web._id}` });
    // A task: one step per person it is given to, due at the end of its due day; personal tasks are nobody's soup.
    const [a, b] = s(sources.taskSource, FIXTURES.task[0]);
    expect([a.candidate.user, b.candidate.user]).toEqual([String(u1), String(u2)]);
    expect(a.key).not.toBe(b.key);
    expect(a.dueAt).toEqual(ist('2026-11-25 00:00'));
    expect(s(sources.taskSource, { ...FIXTURES.task[0], personal: true })).toEqual([]);
    // Payments: Accounts checks, then the admin pays.
    expect(s(sources.paymentRequestSource, FIXTURES.payment_request[0])[0]).toMatchObject({ stage: 'payment_request.accounts_check', team: 'accounts' });
    expect(s(sources.paymentRequestSource, { ...FIXTURES.payment_request[0], status: 'approved', approvedAt: at })[0]).toMatchObject({ stage: 'payment_request.admin_pay', team: 'admins' });
    // Accounts' own request: they may approve it themselves (owner, 2026-12-07), so it waits on Accounts.
    expect(s(sources.paymentRequestSource, { ...FIXTURES.payment_request[0], team: 'accounts' })[0]).toMatchObject({ stage: 'payment_request.accounts_check', team: 'accounts' });
    // Quotations: a discount waits on the head; a parked quote is nobody's soup until its date.
    expect(s(sources.quotationSource, FIXTURES.quotation[0])[0]).toMatchObject({ stage: 'quotation.discount_approval', team: 'sales', candidate: null });
    const open = { ...FIXTURES.quotation[0], discountApproval: undefined };
    expect(s(sources.quotationSource, open)[0]).toMatchObject({ stage: 'quotation.customer', candidate: { user: String(u1) } });
    expect(s(sources.quotationSource, { ...open, hold: { until: ist('2026-11-26 10:00') } })).toEqual([]);
    // Past "valid until": no reminders, for the customer chase or the approval.
    const past = ist('2026-11-22 10:00');
    expect(s(sources.quotationSource, { ...open, validUntil: past })).toEqual([]);
    expect(s(sources.quotationSource, { ...FIXTURES.quotation[0], validUntil: past })).toEqual([]);
    expect(s(sources.quotationSource, { ...open, validUntil: ist('2026-12-30 10:00') })).toHaveLength(1);
    // The discount approval is head-only, and never the seller's to hold.
    expect(s(sources.quotationSource, FIXTURES.quotation[0])[0]).toMatchObject({ notUser: u1 });
    // Leave: head → HR → management on a team clash.
    expect(s(sources.leaveSource, FIXTURES.leave[0])[0]).toMatchObject({ stage: 'leave.head', candidate: { user: String(u1) } });
    expect(s(sources.leaveSource, { ...FIXTURES.leave[0], status: 'pending_hr', decisions: [{ at: ist('2026-11-23 12:00') }] })[0])
      .toMatchObject({ stage: 'leave.hr', team: 'hr', enteredAt: ist('2026-11-23 12:00') });
    expect(s(sources.leaveSource, { ...FIXTURES.leave[0], needsManagement: true })[0]).toMatchObject({ stage: 'leave.management', team: 'admins' });
    // Returns: the clock starts when it entered its status; after inspection the refund is Accounts'.
    const received = { _id: oid(), status: 'received', createdAt: at, timeline: [{ status: 'received', timestamp: ist('2026-11-24 11:00') }], inspection: { at: ist('2026-11-24 12:00') } };
    expect(s(sources.returnSource, received)[0]).toMatchObject({ stage: 'return.refund', team: 'accounts', enteredAt: ist('2026-11-24 11:00') });
    // A return going straight to a supplier: procurement books the pickup, receives it and checks it.
    const ret = (status, extra) => ({ _id: oid(), status, createdAt: at, timeline: [], ...extra });
    const toSupplier = { destination: { kind: 'supplier' }, pickup: { mode: 'supplier_direct' } };
    expect(s(sources.returnSource, ret('approved', toSupplier))[0]).toMatchObject({ stage: 'return.pickup', team: 'procurement' });
    expect(s(sources.returnSource, ret('courier_booked', toSupplier))[0]).toMatchObject({ stage: 'return.in_transit', team: 'procurement' });
    expect(s(sources.returnSource, ret('received', { ...toSupplier, inspection: {} }))[0]).toMatchObject({ team: 'procurement' });
    // After the supplier's check, operations confirms; after inspection, Accounts refunds.
    expect(s(sources.returnSource, ret('received', { ...toSupplier, inspection: { supplierCheck: { passed: true } } }))[0]).toMatchObject({ team: 'operations' });
    expect(s(sources.returnSource, ret('received', { ...toSupplier, inspection: { at, supplierCheck: { passed: true } } }))[0]).toMatchObject({ team: 'accounts' });
    // Each holder's link opens a page they may use: inspection/supplier check on
    // Returns, Accounts' refund on the Refunds page's "Returned items" tab.
    expect(s(sources.returnSource, ret('received', { ...toSupplier, inspection: {} }))[0]).toMatchObject({ hrefTeam: '/team/returns' });
    expect(s(sources.returnSource, ret('received', { ...toSupplier, inspection: { supplierCheck: { passed: true } } }))[0]).toMatchObject({ hrefTeam: '/team/returns' });
    expect(s(sources.returnSource, ret('received', { ...toSupplier, inspection: { at, supplierCheck: { passed: true } } }))[0])
      .toMatchObject({ hrefTeam: '/team/refunds?tab=returns', hrefAdmin: '/admin/refunds' });
    // To our warehouse: still operations.
    expect(s(sources.returnSource, ret('approved', { destination: { kind: 'warehouse' } }))[0]).toMatchObject({ team: 'operations' });
    expect(s(sources.returnSource, ret('courier_booked', { destination: { kind: 'warehouse' }, pickup: { mode: 'courier' } }))[0]).toMatchObject({ team: 'operations' });
    // Extra charges: approved → the GTM person chases the customer.
    expect(s(sources.extraChargeSource, { ...FIXTURES.extra_charge[0], status: 'approved', salesUser: u2, decidedAt: at })[0])
      .toMatchObject({ stage: 'extra_charge.customer_pay', candidate: { user: String(u2) } });
    // Bank transfer: 4 office hours from 10:00 Monday.
    expect(s(sources.bankTransferSource, FIXTURES.bank_transfer[0])[0].dueAt).toEqual(ist('2026-11-23 14:00'));
  });

  it('heat bands by share of the limit used', () => {
    expect([heatOf(0), heatOf(49), heatOf(50), heatOf(99), heatOf(100), heatOf(199), heatOf(200)])
      .toEqual(['cool', 'cool', 'warm', 'warm', 'hot', 'hot', 'burning']);
    expect(percentUsed(ist('2026-11-23 10:00'), ist('2026-11-23 14:00'), ist('2026-11-23 12:00'), CFG.office)).toBe(50);
    // Night and Sunday do not heat it: a 30-min limit (Saturday 17:30 → 18:00 closing);
    // by Monday 10:30 it has used 30 + 30 = 60 office minutes.
    expect(percentUsed(ist('2026-11-21 17:30'), ist('2026-11-21 18:00'), ist('2026-11-23 10:30'), CFG.office)).toBe(200);
    expect(heatWords({ cool: 1, warm: 2, hot: 0, burning: 1 })).toBe('1 burning · 2 warm · 1 cool');
  });
});

// ── The ladder on non-order sources ────────────────────────────────────────

describe('the hot-soup sweep', () => {
  let member; let head; let admin;
  beforeEach(async () => {
    member = await person('operations');
    head = await person('operations', { isHead: true });
    admin = await person('admin', { role: 'admin' });
  });
  const only = (subject) => sources.SOUP_SOURCE_LIST.filter((s) => s.subject === subject);
  const sweep = (when, env = LIVE, subject = null) => runSoupSweep({ now: ist(when), env, ...(subject ? { sources: only(subject) } : {}) });

  it('remind → due → head → admin, each once, to the right people (the admin level tells nobody)', async () => {
    // Logged before opening: counts from 10:00. 2 office days (960 min): due Wed 10:00.
    await problem(member, '2026-11-23 09:30');
    await sweep('2026-11-24 15:00'); // past 75% (Tue 14:00)
    expect(levelsOf((await rows())[0])).toEqual(['remind']);
    await sweep('2026-11-25 10:05');
    await sweep('2026-11-25 14:05'); // + 4 office hours
    await sweep('2026-11-26 10:05'); // + 1 office day (480) = Wed closing → Thu opening
    const [row] = await rows();
    expect(row).toMatchObject({ subject: 'problem', refLabel: expect.stringMatching(/^Problem /), hrefTeam: expect.stringMatching(/^\/team\/problems\//) });
    expect(row.ownerAtLate).toMatchObject({ user: member._id, source: 'holder' });
    expect(levelsOf(row)).toEqual(['remind', 'due', 'head', 'admin']);
    expect(pushes.map((p) => p.to)).toEqual([[String(member._id)], [String(head._id)]]);
    expect(pushes[0].urls[0]).toMatch(/^\/team\/problems\//);
    // The pop-up line opens the item, not an order.
    const line = await StaffTaskInbox.findOne({ user: member._id, kind: 'followup_due' }).lean();
    expect(line.href).toMatch(/^\/team\/problems\//);
    expect(line.order).toBeUndefined();
    // Again, and twice at once: nothing more.
    await Promise.all([sweep('2026-11-26 10:10'), sweep('2026-11-26 10:10')]);
    expect(pushes).toHaveLength(2);
    expect((await rows())[0].levelsReached).toHaveLength(4);
  });

  it('nobody can hold it (Accounts: no head, no members) → Unassigned; nobody is told, not even an admin', async () => {
    await transfer('2026-11-23 10:00');
    await sweep('2026-11-23 14:05');
    await sweep('2026-11-25 14:05');
    const [row] = await rows();
    expect(row.ownerAtLate).toMatchObject({ user: null, source: 'unassigned' });
    expect(await StaffTaskInbox.countDocuments({ kind: 'followup_due' })).toBe(0); // nobody was told it is theirs
    expect(levelsOf(row)).toEqual(expect.arrayContaining(['head', 'admin'])); // reached and recorded …
    expect(pushes).toHaveLength(0); // … but nobody is told
    expect(await StaffTaskInbox.countDocuments({ user: admin._id })).toBe(0);
  });

  it('Accounts with members but no head → the members hold it together', async () => {
    const a1 = await person('accounts');
    const a2 = await person('accounts');
    await transfer('2026-11-23 10:00');
    await sweep('2026-11-25 10:05');
    const [row] = await rows();
    expect(row.ownerAtLate).toMatchObject({ user: null, team: 'accounts', source: 'team' });
    const due = pushes.find((p) => /^Follow-up due/.test(p.title));
    expect([...due.to].sort()).toEqual([String(a1._id), String(a2._id)].sort());
  });

  it('shadow records everything and sends nothing', async () => {
    await problem(member, '2026-11-23 09:30');
    await sweep('2026-11-26 10:05', SHADOW);
    const [row] = await rows();
    expect(row.levelsReached.every((l) => l.mode === 'shadow' && l.sent === 0)).toBe(true);
    expect(pushes).toHaveLength(0);
    expect(await StaffTaskInbox.countDocuments({})).toBe(0);
  });

  it('a source with its own alerts (tasks) is recorded, never alerted again', async () => {
    await StaffTask.collection.insertOne({
      number: 7, title: 'Fit LED', status: 'todo', bucket: 'open', dueOn: '2026-11-23', dueTime: '12:00', assignee: member._id, team: 'operations',
      createdBy: admin._id, createdAt: ist('2026-11-23 09:30'), rank: 1,
    });
    await sweep('2026-11-24 15:00', LIVE, 'task');
    const [row] = await rows();
    expect(row).toMatchObject({ subject: 'task', lateAt: ist('2026-11-23 12:00') });
    expect(row.levelsReached).toEqual([]);
    expect(pushes).toHaveLength(0);
  });

  it('resolves when the item moves on; orders and soup never resolve each other\'s rows', async () => {
    const { insertedId } = await problem(member, '2026-11-23 09:30');
    await sweep('2026-11-25 10:00');
    // An open order row from the order engine, whose order no longer exists.
    await FollowUpDelay.create({
      key: `order:${oid()}:stock_check:${oid()}:1`, subject: 'order', order: oid(), stage: 'stock_check', team: 'procurement',
      itemKind: 'line', itemId: oid(), enteredAt: ist('2026-11-23 09:30'), dueAt: ist('2026-11-23 11:30'), remindAt: ist('2026-11-23 11:00'),
      owner: { source: 'admins' },
    });
    await sweep('2026-11-25 10:05'); // soup sweep: must not touch the order row
    expect((await FollowUpDelay.findOne({ subject: 'order' }).lean()).open).toBe(true);
    await runFollowUpSweep({ now: ist('2026-11-25 10:06'), env: LIVE }); // order sweep resolves its own row only
    expect((await FollowUpDelay.findOne({ subject: 'order' }).lean()).open).toBe(false);
    expect((await FollowUpDelay.findOne({ subject: 'problem' }).lean()).open).toBe(true);

    await StaffProblem.collection.updateOne({ _id: insertedId }, { $set: { status: 'resolved' } });
    await sweep('2026-11-25 10:10');
    expect((await FollowUpDelay.findOne({ subject: 'problem' }).lean()).open).toBe(false);
  });

  it('a walk is bounded; a truncated walk resolves nothing it did not read', async () => {
    const docs = Array.from({ length: 150 }, () => ({
      title: 'x', by: member._id, team: 'operations', status: 'open', createdAt: ist('2026-11-23 09:30'), updatedAt: ist('2026-11-23 09:30'),
    }));
    await StaffProblem.collection.insertMany(docs);
    const env = { ...LIVE, HOTSOUP_MAX_PER_SOURCE: '100' };
    const out = await sweep('2026-11-25 10:00', env, 'problem');
    expect(out).toMatchObject({ truncated: true, scanned: 100 });
    expect(await FollowUpDelay.countDocuments({})).toBe(100);
    // All 150 read with a higher cap; then a capped pass must not resolve the 50 it skipped.
    await sweep('2026-11-25 10:05', LIVE, 'problem');
    expect(await FollowUpDelay.countDocuments({ open: true })).toBe(150);
    await sweep('2026-11-25 10:10', env, 'problem');
    expect(await FollowUpDelay.countDocuments({ open: true })).toBe(150);
  });
});

// ── The 17:30 summary ──────────────────────────────────────────────────────

describe('the end-of-day summary', () => {
  let member; let admin;
  beforeEach(async () => {
    member = await person('operations');
    await person('operations', { isHead: true });
    admin = await person('admin', { role: 'admin' });
  });
  const summary = (when, env = LIVE) => runSoupSummary({ now: ist(when), env });

  it('one pop-up + push per holder per day, however often it runs', async () => {
    await problem(member, '2026-11-17 09:30'); // long late → burning
    await problem(member, '2026-11-23 09:30'); // fresh → cool
    await transfer('2026-11-23 10:00'); // Accounts, nobody → Unassigned: no summary to anyone
    const first = await summary('2026-11-23 17:30');
    expect(first).toMatchObject({ skipped: null, people: 1, written: 1, pushed: 1 });
    const line = await StaffTaskInbox.findOne({ user: member._id, kind: 'soup_summary' }).lean();
    expect(line).toMatchObject({ key: 'soup:2026-11-23', state: 'alert', href: '/team/hot-soup', title: 'Your hot soup: 2 items' });
    expect(line.text).toMatch(/^1 burning · 1 cool — give a reason for the 1 late one/);
    // An admin never gets "your hot soup".
    expect(pushes.some((p) => p.to.includes(String(admin._id)))).toBe(false);
    expect(await StaffTaskInbox.countDocuments({ user: admin._id })).toBe(0);

    const again = await Promise.all([summary('2026-11-23 17:31'), summary('2026-11-23 17:31')]);
    expect(again.map((r) => r.written)).toEqual([0, 0]);
    expect(pushes).toHaveLength(1);
    expect(await StaffTaskInbox.countDocuments({ kind: 'soup_summary' })).toBe(1);
    // The next office day is a new summary.
    expect((await summary('2026-11-24 17:30')).written).toBe(1);
  });

  it('skipped on Sunday and on a holiday', async () => {
    await problem(member, '2026-11-17 09:30');
    expect((await summary('2026-11-22 17:30')).skipped).toBe('day_off');
    expect((await summary('2026-11-24 17:30', { ...LIVE, STAFF_HOLIDAYS: '2026-11-24' })).skipped).toBe('day_off');
    expect(pushes).toHaveLength(0);
  });

  it('shadow writes and sends nothing, and says who would have got what', async () => {
    await problem(member, '2026-11-17 09:30');
    const out = await summary('2026-11-23 17:30', SHADOW);
    expect(out).toMatchObject({ written: 0, pushed: 0, people: 1 });
    expect(out.preview[0]).toMatchObject({ user: String(member._id), title: 'Your hot soup: 1 item' });
    expect(await StaffTaskInbox.countDocuments({})).toBe(0);
    expect(pushes).toHaveLength(0);
    expect((await summary('2026-11-23 17:30', { ...LIVE, HOTSOUP_MODE: 'off' })).skipped).toBe('off');
  });

  it('reads every source, orders included, hottest first', async () => {
    await problem(member, '2026-11-17 09:30');
    await problem(member, '2026-11-23 09:30');
    const people = await loadPeople();
    const { items, truncated, failed } = await collectOpenItems({ now: ist('2026-11-23 17:30'), cfg: CFG, people });
    expect(failed).toEqual([]);
    expect(truncated).toEqual([]);
    expect(items.map((i) => i.heat)).toEqual(['burning', 'cool']);
    expect(items[0]).toMatchObject({ subject: 'problem', owner: { id: String(member._id) }, late: true, hrefAdmin: expect.stringMatching(/^\/admin\/problems\//) });
  });
});
