/**
 * Supplier returns on the hot-soup ladder (owner, 2026-12-19): a part sent back
 * to a supplier and waiting on their answer, agreement or the promised credit /
 * refund / replacement is PROCUREMENT's to chase — the head, else the members,
 * else Unassigned. Never Operations, never an admin. Before this, no reminder
 * existed for these at all: money could sit with a supplier unnoticed.
 *
 * In-memory Mongo; time moves by passing `now`; push is mocked.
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
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const { default: StaffTaskInbox } = await import('../models/StaffTaskInbox.js');
const { buildIndexes } = await import('../scripts/create-followup-indexes.js');
const { loadHotSoupConfig, SOUP_STAGE_LABELS, SOUP_SOURCES } = await import('../config/hotSoup.js');
const { supplierReturnSource, SOUP_SOURCE_LIST } = await import('../services/hotSoup/sources.js');
const { runSoupSweep } = await import('../services/hotSoup/sweep.js');
const { QUEUES } = await import('../services/returnService.js');

const ist = (s) => new Date(`${s.replace(' ', 'T')}:00+05:30`); // 2026-11-23 is a Monday
const LIVE = Object.freeze({ HOTSOUP_MODE: 'live', FOLLOWUP_MODE: 'live', STAFF_HOLIDAYS: '' });
const CFG = loadHotSoupConfig(LIVE);
const oid = () => new mongoose.Types.ObjectId();
const sweep = (when) => runSoupSweep({ now: ist(when), env: LIVE, sources: [supplierReturnSource] });
const rows = () => FollowUpDelay.find({ subject: 'supplier_return' }).sort({ _id: 1 }).lean();
const pushedTo = () => pushes.flatMap((p) => p.to);

let n = 0;
const person = (team, { isHead = false, role = 'staff' } = {}) => User.create({
  name: `${team} ${++n}`, email: `srt${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role,
  ...(role === 'staff' ? { staff: { team, isHead, active: true } } : {}),
});
const claim = (status, extra = {}) => ({
  _id: oid(), status, supplierName: 'Auto Connections', orderItemIds: [], openedAt: ist('2026-11-23 10:00'), ...extra,
});
// Raw insert: these tests are about who is chased, not the return's own validation.
const supplierReturn = (claims, extra = {}) => ReturnRequest.collection.insertOne({
  order: oid(), status: 'refunded', createdAt: ist('2026-11-20 10:00'), timeline: [], supplierClaims: claims, ...extra,
}).then((r) => r.insertedId);

beforeAll(async () => {
  await FollowUpDelay.init();
  await buildIndexes({ apply: true, log: () => {} });
});
beforeEach(() => { pushes.length = 0; });

describe('which supplier claims are chased, and by whom', () => {
  const doc = (claims) => ({ _id: oid(), createdAt: ist('2026-11-20 10:00'), supplierClaims: claims });
  const at = ist('2026-11-23 10:00');

  it('is a source of its own, called "Supplier returns"', () => {
    expect(SOUP_SOURCE_LIST).toContain(supplierReturnSource);
    expect(SOUP_SOURCES.supplier_return).toBe('Supplier returns');
  });

  it('every waiting stage is Procurement\'s — never Operations, never the admins', () => {
    const answered = ist('2026-11-24 11:00');
    const promised = ist('2026-11-25 12:00');
    const steps = supplierReturnSource.steps(doc([
      claim('open'),
      claim('accepted', { answer: { accepted: true, at: answered } }),
      claim('promised', { answer: { at: answered }, settlement: { kind: 'credit_note', promisedAt: promised } }),
    ]), CFG, at);
    expect(steps.map((s) => s.stage)).toEqual(['supplier_return.answer', 'supplier_return.settle', 'supplier_return.money']);
    for (const s of steps) {
      expect(s).toMatchObject({ team: 'procurement', acceptTeams: ['procurement'], candidate: null, hrefTeam: '/team/returns?tab=supplier' });
      expect(SOUP_STAGE_LABELS[s.stage]).toMatch(/^Supplier return — /);
    }
    // Each clock starts when the claim reached that stage.
    expect(steps.map((s) => s.enteredAt)).toEqual([at, answered, promised]);
    // Answer: 2 office days from Monday 10:00 → Wednesday 10:00.
    expect(steps[0].dueAt).toEqual(ist('2026-11-25 10:00'));
  });

  it('a settled or rejected claim is nobody\'s soup', () => {
    expect(supplierReturnSource.steps(doc([claim('settled'), claim('rejected')]), CFG, at)).toEqual([]);
  });

  it('two suppliers on one return → two separate steps with stable keys', () => {
    const d = doc([claim('open'), claim('open', { supplierName: 'Bosch India' })]);
    const steps = supplierReturnSource.steps(d, CFG, at);
    expect(steps).toHaveLength(2);
    expect(steps[0].key).not.toBe(steps[1].key);
    expect(supplierReturnSource.steps(d, CFG, at).map((s) => s.key)).toEqual(steps.map((s) => s.key));
    expect(steps.map((s) => s.itemName)).toEqual(['Auto Connections', 'Bosch India']);
  });

  it('the Procurement "Supplier returns" list shows every claim it is reminded about', () => {
    expect(QUEUES.supplier.query()).toEqual({ 'supplierClaims.status': { $in: ['open', 'accepted', 'promised'] } });
  });
});

describe('the sweep: Procurement head → members → Unassigned', () => {
  let opsHead; let opsMember; let admin;
  beforeEach(async () => {
    // Operations is fully staffed: it must still hear nothing about supplier returns.
    opsHead = await person('operations', { isHead: true });
    opsMember = await person('operations');
    admin = await person('admin', { role: 'admin' });
  });
  const nobodyElse = () => {
    for (const u of [opsHead, opsMember, admin]) expect(pushedTo()).not.toContain(String(u._id));
  };

  it('goes to the Procurement head — and Operations and the admin get nothing', async () => {
    const head = await person('procurement', { isHead: true });
    const member = await person('procurement');
    await supplierReturn([claim('open')]);
    await sweep('2026-11-24 15:00'); // past 75% (Tue 14:00)
    await sweep('2026-11-25 10:05'); // past due (Wed 10:00)
    const [row] = await rows();
    expect(row).toMatchObject({ team: 'procurement', refLabel: expect.stringMatching(/^Return /), itemName: 'Auto Connections' });
    expect(row.ownerAtLate).toMatchObject({ user: head._id, source: 'team_head' });
    // Remind (a pop-up line) then due (pop-up + phone push): both to the head only.
    const lines = await StaffTaskInbox.find({ kind: 'followup_due' }).lean();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => String(l.user) === String(head._id) && l.href === '/team/returns?tab=supplier')).toBe(true);
    expect(pushes.map((p) => p.to)).toEqual([[String(head._id)]]);
    expect(pushes[0].urls[0]).toBe('/team/returns?tab=supplier');
    expect(pushes[0]).toMatchObject({
      title: expect.stringMatching(/^Follow-up due: Return [0-9A-F]{6}$/),
      body: 'Auto Connections · Supplier return — get the supplier\'s answer. Open the panel to move it on.',
    });
    expect(pushedTo()).not.toContain(String(member._id));
    nobodyElse();
    expect(await StaffTaskInbox.countDocuments({ user: { $in: [opsHead._id, opsMember._id, admin._id] } })).toBe(0);
  });

  it('no Procurement head → the Procurement members together', async () => {
    const m1 = await person('procurement');
    const m2 = await person('procurement');
    await supplierReturn([claim('accepted', { answer: { accepted: true, at: ist('2026-11-23 10:00') } })]);
    await sweep('2026-11-26 10:05'); // settle: 3 office days → due Thu 10:00
    const [row] = await rows();
    expect(row.ownerAtLate).toMatchObject({ user: null, team: 'procurement', source: 'team' });
    const due = pushes.find((p) => /^Follow-up due/.test(p.title));
    expect([...due.to].sort()).toEqual([String(m1._id), String(m2._id)].sort());
    nobodyElse();
  });

  it('nobody in Procurement → Unassigned; Operations is still not told', async () => {
    await supplierReturn([claim('open')]);
    await sweep('2026-11-26 10:05');
    const [row] = await rows();
    expect(row.ownerAtLate).toMatchObject({ user: null, source: 'unassigned' });
    expect(pushes).toHaveLength(0);
  });

  it('a rerun (and two at once) sends nothing twice', async () => {
    const head = await person('procurement', { isHead: true });
    await supplierReturn([claim('open')]);
    await sweep('2026-11-25 10:05');
    const sent = pushes.length;
    expect(sent).toBeGreaterThan(0);
    await sweep('2026-11-25 10:10');
    await Promise.all([sweep('2026-11-25 10:15'), sweep('2026-11-25 10:15')]);
    expect(pushes).toHaveLength(sent);
    expect(await rows()).toHaveLength(1);
    expect(pushedTo().every((id) => id === String(head._id))).toBe(true);
  });

  it('once the supplier\'s money is in (settled), the reminder closes', async () => {
    await person('procurement', { isHead: true });
    const id = await supplierReturn([claim('promised', { settlement: { kind: 'refund', promisedAt: ist('2026-11-23 10:00') } })]);
    await sweep('2026-11-27 10:00'); // money: 5 office days; reminded from 75% (Thu 16:00)
    expect((await rows())[0]).toMatchObject({ stage: 'supplier_return.money', open: true });
    await ReturnRequest.collection.updateOne({ _id: id }, { $set: { 'supplierClaims.0.status': 'settled' } });
    await sweep('2026-11-27 10:05');
    expect((await rows())[0].open).toBe(false);
  });
});
