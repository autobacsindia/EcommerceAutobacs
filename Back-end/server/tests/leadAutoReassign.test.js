/**
 * The 15-minute rule (services/leadAutoAssign/reassignService.js): a handed-out lead
 * nobody touched moves to the next person once; missed again it stays and the head is
 * told; a lead someone touched — a follow-up, a Call tap, a WhatsApp message, a head
 * moving it, the lead closing — is never taken away. Concurrent sweeps move it once.
 */
import { jest } from '@jest/globals';

const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: SalesRep } = await import('../models/SalesRep.js');
const { default: LeadAutoAssignState } = await import('../models/LeadAutoAssignState.js');
const { runLeadAutoAssignSweep } = await import('../services/leadAutoAssign/index.js');
const { recordCallTap } = await import('../services/salesActivityService.js');
const { reassignMetaLead } = await import('../services/metaLeadFollowUpService.js');
const { default: metaLeadRepository } = await import('../repositories/metaLeadRepository.js');

jest.setTimeout(60000);
const ist = (s) => new Date(`${s}+05:30`);
const at = (hhmm, day = '2026-11-17') => ist(`${day}T${hhmm}:00`); // 17 Nov 2026 = Tuesday
const ENV = { ...process.env };

let n = 0;
async function person(name, staff = {}) {
  n += 1;
  return User.create({
    name, email: `re${n}@autobacs.test`, phone: `91000000${String(n).padStart(2, '0')}`, passwordHash: 'x', role: 'staff',
    staff: { active: true, isHead: false, team: 'sales', subRole: 'executive', ...staff },
  });
}
async function metaLead(arrived) {
  n += 1;
  const doc = await MetaLead.create({ sheetKey: `l:${n}`, metaLeadId: `l:${n}`, tab: 'thar', product: 'Thar grill', sortAt: arrived, phone: `+9198700${String(n).padStart(5, '0')}` });
  await MetaLead.collection.updateOne({ _id: doc._id }, { $set: { createdAt: arrived } });
  return doc;
}
async function websiteLead(arrived) {
  n += 1;
  return Lead.create({
    identityKey: `phone:98700${String(n).padStart(5, '0')}`, phone: `98700${String(n).padStart(5, '0')}`,
    sources: [{ type: 'consultation', capturedAt: arrived }], primarySource: 'consultation', cycleStartedAt: arrived,
  });
}
const meta = (id) => MetaLead.findById(id).lean();
const web = (id) => Lead.findById(id).lean();
const ownerOf = async (l) => String((await SalesRep.findById(l.assignedRep).lean()).user);
const sweep = (when) => runLeadAutoAssignSweep(when);

let akash; let abhijeet; let nizam; let headUser;
beforeEach(async () => {
  process.env.LEAD_AUTO_ASSIGN = 'on';
  await LeadAutoAssignState.create({ _id: 'state', since: ist('2026-11-01T00:00:00') });
  akash = await person('Akash');
  abhijeet = await person('Abhijeet');
  nizam = await person('Nizam');
  headUser = await person('Head', { isHead: true, subRole: undefined });
});
afterEach(async () => { process.env = { ...ENV }; await dbHandler.clearDatabase(); });

describe('nobody touched it', () => {
  it('moves to the next person after 15 office minutes, once; then stays and the head is told', async () => {
    const lead = await metaLead(at('11:50'));
    await sweep(at('12:00'));
    expect(String((await meta(lead._id)).followingUpBy)).toBe(String(akash._id));

    expect((await sweep(at('12:14'))).moved).toHaveLength(0);

    const first = await sweep(at('12:15'));
    expect(first.moved).toEqual([expect.objectContaining({ leadId: String(lead._id), fromName: 'Akash' })]);
    let row = await meta(lead._id);
    expect(String(row.followingUpBy)).toBe(String(abhijeet._id));
    expect(row.followingUpName).toBe('Abhijeet');
    expect(row.autoAssign).toMatchObject({ round: 2, at: at('12:15'), dueAt: at('12:30') });
    expect(row.autoAssign.tried.map(String)).toEqual([String(akash._id), String(abhijeet._id)]);
    expect(row.nextFollowUpAt).toEqual(at('13:00')); // the customer's first follow-up time stays
    expect(row.followUpLog.at(-1)).toMatchObject({ type: 'reassign', byName: 'Automatic', notes: expect.stringContaining('from Akash to Abhijeet') });

    const second = await sweep(at('12:30'));
    expect(second.moved).toHaveLength(0);
    expect(second.missed).toEqual([expect.objectContaining({ leadId: String(lead._id), fromName: 'Abhijeet' })]);
    row = await meta(lead._id);
    expect(String(row.followingUpBy)).toBe(String(abhijeet._id));
    expect(row.autoAssign).toMatchObject({ dueAt: null, headAlertedAt: at('12:30') });

    const later = await sweep(at('13:30'));
    expect(later.moved).toHaveLength(0);
    expect(later.missed).toHaveLength(0);
  });

  it('a website lead moves the same way, to a different person', async () => {
    const lead = await websiteLead(at('11:50'));
    await sweep(at('12:00'));
    expect(await ownerOf(await web(lead._id))).toBe(String(akash._id));
    await sweep(at('12:15'));
    const row = await web(lead._id);
    expect(await ownerOf(row)).toBe(String(abhijeet._id));
    expect(String(row.assignedTo)).toBe(String(abhijeet._id));
    expect(row.activities.at(-1)).toMatchObject({ type: 'assignment', meta: expect.objectContaining({ via: 'auto', action: 'auto_reassign' }) });
    expect(row.activities.at(-1).by).toBeUndefined();
  });

  it('three sweeps at once move it exactly once', async () => {
    const lead = await metaLead(at('11:50'));
    await sweep(at('12:00'));
    const runs = await Promise.all([sweep(at('12:15')), sweep(at('12:15')), sweep(at('12:15'))]);
    expect(runs.reduce((s, r) => s + r.moved.length, 0)).toBe(1);
    const row = await meta(lead._id);
    expect(row.followUpLog.filter((e) => e.type === 'reassign')).toHaveLength(1);
    expect(row.autoAssign.round).toBe(2);
  });

  it('a night lead: handed out at 10 am, moves at 11 am, the next person also gets 60 minutes', async () => {
    const lead = await metaLead(at('22:30', '2026-11-16'));
    expect((await sweep(at('22:31', '2026-11-16'))).skipped).toBe('closed');
    await sweep(at('10:00'));
    expect((await sweep(at('10:30'))).moved).toHaveLength(0);
    expect((await sweep(at('11:00'))).moved).toHaveLength(1);
    expect((await meta(lead._id)).autoAssign.dueAt).toEqual(at('12:00'));
  });

  it('a deadline that falls overnight is handled the next morning, never at night', async () => {
    const lead = await metaLead(at('17:54'));
    await sweep(at('17:55')); // due 10:10 tomorrow (5 office minutes tonight, 10 tomorrow)
    expect((await sweep(at('19:00'))).skipped).toBe('closed');
    expect((await sweep(at('10:09', '2026-11-18'))).moved).toHaveLength(0);
    expect((await sweep(at('10:10', '2026-11-18'))).moved).toHaveLength(1);
    expect(String((await meta(lead._id)).followingUpBy)).toBe(String(abhijeet._id));
  });

  it('nobody else to give it to: the head is told, it stays', async () => {
    await User.updateMany({ _id: { $in: [abhijeet._id, nizam._id] } }, { 'staff.active': false });
    const lead = await metaLead(at('11:50'));
    await sweep(at('12:00'));
    const res = await sweep(at('12:15'));
    expect(res.missed).toHaveLength(1);
    expect(String((await meta(lead._id)).followingUpBy)).toBe(String(akash._id));
    expect(headUser).toBeTruthy();
  });
});

describe('someone touched it: it stays', () => {
  it('a follow-up written by the owner', async () => {
    const lead = await metaLead(at('11:50'));
    await sweep(at('12:00'));
    await MetaLead.updateOne({ _id: lead._id }, { $push: { followUpLog: { type: 'follow_up', at: at('12:10'), by: akash._id, byName: 'Akash', status: 'responded' } } });
    const res = await sweep(at('12:15'));
    expect(res.moved).toHaveLength(0);
    const row = await meta(lead._id);
    expect(String(row.followingUpBy)).toBe(String(akash._id));
    expect(row.autoAssign).toMatchObject({ dueAt: null, settledAt: at('12:15') });
    expect((await sweep(at('12:30'))).moved).toHaveLength(0);
  });

  it('a Call tap from the panel, even before the outcome is written', async () => {
    const lead = await metaLead(at('11:50'));
    await sweep(at('12:00'));
    await recordCallTap(akash, { source: 'meta_lead', id: String(lead._id) }, at('12:05'));
    await sweep(at('12:15'));
    expect(String((await meta(lead._id)).followingUpBy)).toBe(String(akash._id));
  });

  it('a Call tap from before the hand-out does not count', async () => {
    const lead = await metaLead(at('11:50'));
    await recordCallTap(akash, { source: 'meta_lead', id: String(lead._id) }, at('11:55'));
    await sweep(at('12:00'));
    await sweep(at('12:15'));
    expect(String((await meta(lead._id)).followingUpBy)).toBe(String(abhijeet._id));
  });

  it('the GTM head moved it by hand', async () => {
    const lead = await metaLead(at('11:50'));
    await sweep(at('12:00'));
    await reassignMetaLead(headUser, String(lead._id), String(nizam._id));
    const res = await sweep(at('12:15'));
    expect(res.moved).toHaveLength(0);
    expect(String((await meta(lead._id)).followingUpBy)).toBe(String(nizam._id));
  });

  it('a follow-up saved in the same instant as the move wins (compare-and-set)', async () => {
    const lead = await metaLead(at('11:50'));
    await sweep(at('12:00'));
    const seen = await meta(lead._id);
    await MetaLead.updateOne({ _id: lead._id }, { $push: { followUpLog: { type: 'follow_up', at: at('12:14'), by: akash._id, status: 'responded' } } });
    const moved = await metaLeadRepository.autoMove(lead._id, {
      fromUserId: seen.followingUpBy, seenAt: seen.autoAssign.at, to: abhijeet, dueAt: at('12:30'), at: at('12:15'), entry: { type: 'reassign', at: at('12:15'), byName: 'Automatic' },
    });
    expect(moved).toBeNull();
    expect(String((await meta(lead._id)).followingUpBy)).toBe(String(akash._id));
  });

  it('website lead: a follow-up activity, a CRM contact, or the lead closing', async () => {
    const [a, b, c] = [await websiteLead(at('11:50')), await websiteLead(at('11:51')), await websiteLead(at('11:52'))];
    await sweep(at('12:00'));
    const owners = await Promise.all([a, b, c].map(async (l) => ownerOf(await web(l._id))));
    await Lead.updateOne({ _id: a._id }, { $push: { activities: { type: 'follow_up', by: akash._id, at: at('12:05') } } });
    await Lead.updateOne({ _id: b._id }, { $set: { lastContactedAt: at('12:06') } });
    await Lead.updateOne({ _id: c._id }, { $set: { status: 'won' } });
    const res = await sweep(at('12:15'));
    expect(res.moved).toHaveLength(0);
    expect(await Promise.all([a, b, c].map(async (l) => ownerOf(await web(l._id))))).toEqual(owners);
    for (const l of [a, b]) expect((await web(l._id)).autoAssign.settledAt).toEqual(at('12:15'));
    // A closed lead is not even read by the due sweep (it reads open leads only): it never moves.
    expect((await sweep(at('12:30'))).moved).toHaveLength(0);
    expect(await ownerOf(await web(c._id))).toBe(owners[2]);
  });
});

describe('cost: every read the sweep makes rides an index (no full collection scan)', () => {
  it('candidates and due leads, Meta and website', async () => {
    const { default: mongoose } = await import('mongoose');
    await metaLead(at('11:50'));
    await websiteLead(at('11:51'));
    await sweep(at('12:00'));
    const seen = [];
    mongoose.set('debug', (collection, method, filter) => {
      if (method === 'find' && ['metaleads', 'leads'].includes(collection)) seen.push({ collection, filter });
    });
    try {
      await sweep(at('12:15'));
    } finally {
      mongoose.set('debug', false);
    }
    expect(seen.length).toBeGreaterThanOrEqual(4); // 2 kinds × (due + candidates)
    for (const { collection, filter } of seen) {
      const plan = JSON.stringify((await mongoose.connection.collection(collection).find(filter).explain()).queryPlanner.winningPlan);
      expect({ collection, filter, scan: plan.includes('COLLSCAN') }).toEqual({ collection, filter, scan: false });
    }
  });
});
