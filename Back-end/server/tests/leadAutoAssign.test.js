/**
 * Automatic lead hand-out (services/leadAutoAssign):
 *   - who is in the turn: members, the head only when no member is available, people on
 *     leave skipped, "clocked in" only once someone has clocked in
 *   - which leads: new ones only (not the backlog, not dormant sign-ups, not WhatsApp-only)
 *   - office hours: night / Sunday leads wait for 10 am and get the longer window
 *   - exactly one owner under concurrent sweeps, and a lead is handed out once
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: SalesRep } = await import('../models/SalesRep.js');
const { default: LeadAutoAssignState } = await import('../models/LeadAutoAssignState.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: LeaveRequest } = await import('../models/hr/LeaveRequest.js');
const { default: AttendancePunch } = await import('../models/hr/AttendancePunch.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { availablePool, pickInTurn, attendanceToday, salesTeam } = await import('../services/leadAutoAssign/rotation.js');
const { runAutoAssign, touchWindowMin } = await import('../services/leadAutoAssign/assignService.js');
const { nextInTurn: chatNextInTurn } = await import('../services/rexa/chatOwnerService.js');

jest.setTimeout(60000);
const ist = (s) => new Date(`${s}+05:30`);
const TUE_NOON = ist('2026-11-17T12:00:00'); // a Tuesday, office hours
const ENV = { ...process.env };

let n = 0;
async function person(name, staff = {}) {
  n += 1;
  return User.create({
    name, email: `auto${n}@autobacs.test`, phone: `90000000${String(n).padStart(2, '0')}`, passwordHash: 'x', role: 'staff',
    staff: { active: true, isHead: false, team: 'sales', subRole: 'executive', ...staff },
  });
}
const head = () => person('Head', { isHead: true, subRole: undefined });

/** A Meta lead row that arrived at `at`. */
async function metaLead(at, extra = {}) {
  n += 1;
  const doc = await MetaLead.create({ sheetKey: `l:${n}`, metaLeadId: `l:${n}`, tab: 'jimny', product: 'Jimny lift kit', sortAt: at, phone: `+9198765${String(n).padStart(5, '0')}`, ...extra });
  await MetaLead.collection.updateOne({ _id: doc._id }, { $set: { createdAt: at } });
  return doc;
}
/** A website lead whose cycle opened at `at`. */
async function websiteLead(at, types = ['consultation'], extra = {}) {
  n += 1;
  return Lead.create({
    identityKey: `phone:98765${String(n).padStart(5, '0')}`, phone: `98765${String(n).padStart(5, '0')}`, name: 'Customer',
    sources: types.map((type) => ({ type, capturedAt: at })), primarySource: types[0], cycleStartedAt: at, ...extra,
  });
}
const meta = (id) => MetaLead.findById(id).lean();
const web = (id) => Lead.findById(id).lean();
const repUser = async (lead) => (lead.assignedRep ? String((await SalesRep.findById(lead.assignedRep).lean()).user) : null);

/** HR rows written raw: only the fields the rotation reads. */
async function hrProfile(user) {
  const _id = new mongoose.Types.ObjectId();
  n += 1;
  await EmployeeProfile.collection.insertOne({ _id, user: user._id, name: user.name, status: 'active', employeeCode: `E${n}` });
  return _id;
}
const onLeave = async (user, day) => LeaveRequest.collection.insertOne({ employee: await hrProfile(user), number: `LV-${n += 1}`, from: day, to: day, status: 'approved' });
const punch = async (user, day, type = 'in', employee = null) => AttendancePunch.collection.insertOne({
  employee: employee || await hrProfile(user), user: user._id, date: day, type, status: 'accepted', at: new Date(), clientPunchId: `p${n += 1}`,
});

beforeEach(async () => {
  process.env.LEAD_AUTO_ASSIGN = 'on';
  // Hand-out "started" well before the leads below (the go-live date guard has its own test).
  await LeadAutoAssignState.create({ _id: 'state', since: ist('2026-11-01T00:00:00') });
});
afterEach(async () => { process.env = { ...ENV }; await dbHandler.clearDatabase(); });

describe('who is in the turn (pure)', () => {
  const u = (id, isHead = false) => ({ _id: id, staff: { isHead } });
  const none = { onLeave: new Set(), clockedIn: new Set() };
  const team = [u('a'), u('b'), u('c'), u('h', true)];

  it('members only; the head only when no member is available', () => {
    expect(availablePool(team, none).map((p) => p._id)).toEqual(['a', 'b', 'c']);
    expect(availablePool(team, { onLeave: new Set(['a', 'b', 'c']), clockedIn: new Set() }).map((p) => p._id)).toEqual(['h']);
  });

  it('people on leave are skipped, unless they clocked in anyway', () => {
    expect(availablePool(team, { onLeave: new Set(['b']), clockedIn: new Set() }).map((p) => p._id)).toEqual(['a', 'c']);
    expect(availablePool(team, { onLeave: new Set(['b']), clockedIn: new Set(['b']) }).map((p) => p._id)).toEqual(['b']);
  });

  it('once anyone has clocked in, only those who have; before that, everyone not on leave', () => {
    expect(availablePool(team, { onLeave: new Set(), clockedIn: new Set(['c']) }).map((p) => p._id)).toEqual(['c']);
    expect(availablePool(team, { onLeave: new Set(['a']), clockedIn: new Set() }).map((p) => p._id)).toEqual(['b', 'c']);
  });

  it('turns go round, and never back to someone excluded', () => {
    const pool = [u('a'), u('b'), u('c')];
    expect([1, 2, 3, 4].map((s) => pickInTurn(pool, s)._id)).toEqual(['a', 'b', 'c', 'a']);
    expect([1, 2, 3].map((s) => pickInTurn(pool, s, ['b'])._id)).toEqual(['a', 'c', 'c']);
    expect(pickInTurn([u('a')], 1, ['a'])).toBeNull();
  });
});

describe('HR attendance, read live', () => {
  it('reads approved leave and the last punch for today (India date)', async () => {
    const [a, b, c] = [await person('Akash'), await person('Abhijeet'), await person('Nizam')];
    await onLeave(a, '2026-11-17');
    const emp = await hrProfile(b);
    await punch(b, '2026-11-17', 'in', emp);
    await punch(c, '2026-11-16', 'in'); // yesterday: does not count
    const facts = await attendanceToday(await salesTeam(), TUE_NOON);
    expect([...facts.onLeave]).toEqual([String(a._id)]);
    expect([...facts.clockedIn]).toEqual([String(b._id)]);
  });

  it('someone who clocked out is not "clocked in"', async () => {
    const a = await person('Akash');
    const emp = await hrProfile(a);
    await punch(a, '2026-11-17', 'in', emp);
    await punch(a, '2026-11-17', 'out', emp);
    expect((await attendanceToday(await salesTeam(), TUE_NOON)).clockedIn.size).toBe(0);
  });

  it('the WhatsApp chat turn skips people on leave too', async () => {
    const [a, b] = [await person('Akash'), await person('Abhijeet')];
    await onLeave(a, formatToday());
    const picks = [await chatNextInTurn(), await chatNextInTurn()];
    expect(picks.map((p) => String(p._id))).toEqual([String(b._id), String(b._id)]);
  });
});
const formatToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

describe('handing out new leads', () => {
  it('LEAD_AUTO_ASSIGN=off switches it off (on by default)', async () => {
    process.env.LEAD_AUTO_ASSIGN = 'off';
    await person('Akash');
    const lead = await metaLead(ist('2026-11-17T11:50:00'));
    expect((await runAutoAssign(TUE_NOON)).skipped).toBe('off');
    expect((await meta(lead._id)).followingUpBy).toBeNull();
  });

  it('gives Meta and website leads out in turn, with a 15-minute window and the first follow-up deadline', async () => {
    const [a, b] = [await person('Akash'), await person('Abhijeet')];
    await head();
    const m1 = await metaLead(ist('2026-11-17T11:50:00'));
    const m2 = await metaLead(ist('2026-11-17T11:55:00'));
    const w1 = await websiteLead(ist('2026-11-17T11:56:00'));

    const { assigned } = await runAutoAssign(TUE_NOON);
    expect(assigned).toHaveLength(3);
    const owners = [String((await meta(m1._id)).followingUpBy), String((await meta(m2._id)).followingUpBy), await repUser(await web(w1._id))];
    expect(owners).toEqual([String(a._id), String(b._id), String(a._id)]);

    const row = await meta(m1._id);
    expect(row.autoAssign).toMatchObject({ round: 1, at: TUE_NOON, dueAt: ist('2026-11-17T12:15:00') });
    expect(row.autoAssign.tried.map(String)).toEqual([String(a._id)]);
    expect(row.nextFollowUpAt).toEqual(ist('2026-11-17T13:00:00')); // the usual 60-minute first follow-up
    expect(row.sheetDirty).toBe(true); // the sheet hears who has it
    expect(row.followUpLog).toEqual([expect.objectContaining({ type: 'claim', byName: 'Automatic' })]);
    expect(row.followUpLog[0].by).toBeUndefined(); // no person did it: never counts as "touched"

    const w = await web(w1._id);
    expect(w.autoAssign.dueAt).toEqual(ist('2026-11-17T12:15:00'));
    expect(w.assignedTo).toEqual(a._id);
    expect(w.activities).toEqual([expect.objectContaining({ type: 'assignment', meta: expect.objectContaining({ via: 'auto' }) })]);
    expect(w.activities[0].by).toBeUndefined();
  });

  it('two sweeps at once: one owner per lead, one history line; a later sweep changes nothing', async () => {
    await person('Akash'); await person('Abhijeet'); await person('Akhil');
    const leads = await Promise.all([1, 2, 3, 4].map((i) => metaLead(ist(`2026-11-17T11:4${i}:00`))));
    const webs = await Promise.all([1, 2].map((i) => websiteLead(ist(`2026-11-17T11:3${i}:00`))));

    const runs = await Promise.all([runAutoAssign(TUE_NOON), runAutoAssign(TUE_NOON), runAutoAssign(TUE_NOON)]);
    expect(runs.reduce((s, r) => s + r.assigned.length, 0)).toBe(6);
    for (const l of leads) {
      const row = await meta(l._id);
      expect(row.followingUpBy).not.toBeNull();
      expect(row.followUpLog).toHaveLength(1);
    }
    for (const l of webs) expect((await web(l._id)).activities).toHaveLength(1);

    const before = await MetaLead.find().lean();
    expect((await runAutoAssign(new Date(TUE_NOON.getTime() + 60_000))).assigned).toHaveLength(0);
    expect(await MetaLead.find().lean()).toEqual(before);
  });

  it('a lead someone took by hand first is left with them', async () => {
    const [a, b] = [await person('Akash'), await person('Abhijeet')];
    const lead = await metaLead(ist('2026-11-17T11:50:00'), { followingUpBy: b._id, followingUpName: 'Abhijeet' });
    expect((await runAutoAssign(TUE_NOON)).assigned).toHaveLength(0);
    const row = await meta(lead._id);
    expect(String(row.followingUpBy)).toBe(String(b._id));
    expect(row.autoAssign).toBeUndefined();
    expect(a).toBeTruthy();
  });

  it('only new leads: not before go-live, not older than the look-back, not dormant sign-ups or WhatsApp-only', async () => {
    await LeadAutoAssignState.deleteMany({});
    await person('Akash');
    const backlog = await metaLead(ist('2026-11-17T09:00:00'));
    const dormant = await websiteLead(ist('2026-11-17T11:00:00'), ['dormant_user']);
    const chatOnly = await websiteLead(ist('2026-11-17T11:00:00'), ['whatsapp_chat']);
    const closed = await websiteLead(ist('2026-11-17T11:00:00'), ['consultation'], { status: 'contacted' });

    // First sweep ever: hand-out starts now, so the lead from 9 am is backlog.
    expect((await runAutoAssign(TUE_NOON)).assigned).toHaveLength(0);
    expect((await LeadAutoAssignState.findById('state').lean()).since).toEqual(TUE_NOON);

    const fresh = await metaLead(ist('2026-11-17T12:03:00'));
    const mixed = await websiteLead(ist('2026-11-17T12:04:00'), ['dormant_user', 'cart_abandoned']);
    const { assigned } = await runAutoAssign(ist('2026-11-17T12:05:00'));
    expect(assigned.map((x) => x.leadId).sort()).toEqual([String(fresh._id), String(mixed._id)].sort());
    for (const l of [dormant, chatOnly, closed]) expect((await web(l._id)).assignedRep).toBeNull();
    expect((await meta(backlog._id)).followingUpBy).toBeNull();

    // Five days later a lead from before the look-back is never reached.
    await LeadAutoAssignState.updateOne({ _id: 'state' }, { since: ist('2026-11-01T00:00:00') });
    const stale = await metaLead(ist('2026-11-17T12:30:00'));
    expect((await runAutoAssign(ist('2026-11-23T12:00:00'))).assigned).toHaveLength(0);
    expect((await meta(stale._id)).followingUpBy).toBeNull();
  });

  it('a lead removed from the sheet is not handed out', async () => {
    await person('Akash');
    const gone = await metaLead(ist('2026-11-17T11:50:00'), { removedFromSheetAt: ist('2026-11-17T11:55:00') });
    await runAutoAssign(TUE_NOON);
    expect((await meta(gone._id)).followingUpBy).toBeNull();
  });
});

describe('night and Sunday leads', () => {
  it('wait for 10 am, then get 60 office minutes', async () => {
    const a = await person('Akash');
    const sunday = await metaLead(ist('2026-11-22T15:00:00'));
    const night = await websiteLead(ist('2026-11-22T22:30:00'));

    expect((await runAutoAssign(ist('2026-11-22T15:01:00'))).skipped).toBe('closed');
    expect((await runAutoAssign(ist('2026-11-23T09:59:00'))).skipped).toBe('closed');
    expect((await meta(sunday._id)).followingUpBy).toBeNull();

    const monday = ist('2026-11-23T10:00:00');
    expect((await runAutoAssign(monday)).assigned).toHaveLength(2);
    expect((await meta(sunday._id)).autoAssign.dueAt).toEqual(ist('2026-11-23T11:00:00'));
    expect((await web(night._id)).autoAssign.dueAt).toEqual(ist('2026-11-23T11:00:00'));
    expect(String((await meta(sunday._id)).followingUpBy)).toBe(String(a._id));
  });

  it('a lead at 5:55 pm gets 15 office minutes: 5 tonight, 10 tomorrow morning', async () => {
    await person('Akash');
    const late = await metaLead(ist('2026-11-17T17:54:00'));
    await runAutoAssign(ist('2026-11-17T17:55:00'));
    expect((await meta(late._id)).autoAssign.dueAt).toEqual(ist('2026-11-18T10:10:00'));
    expect(touchWindowMin(ist('2026-11-17T18:00:00'))).toBe(60);
  });
});

describe('who gets it', () => {
  it('skips people on leave, and goes to the head only when no member is available', async () => {
    const [a, b] = [await person('Akash'), await person('Abhijeet')];
    const h = await head();
    await onLeave(a, '2026-11-17');
    const l1 = await metaLead(ist('2026-11-17T11:50:00'));
    const l2 = await metaLead(ist('2026-11-17T11:51:00'));
    await runAutoAssign(TUE_NOON);
    expect(String((await meta(l1._id)).followingUpBy)).toBe(String(b._id));
    expect(String((await meta(l2._id)).followingUpBy)).toBe(String(b._id));

    await onLeave(b, '2026-11-17');
    const l3 = await metaLead(ist('2026-11-17T12:01:00'));
    await runAutoAssign(ist('2026-11-17T12:02:00'));
    expect(String((await meta(l3._id)).followingUpBy)).toBe(String(h._id));
  });

  it('when people have clocked in, only they get leads', async () => {
    const [a, b] = [await person('Akash'), await person('Abhijeet')];
    await punch(b, '2026-11-17');
    const l1 = await metaLead(ist('2026-11-17T11:50:00'));
    const l2 = await metaLead(ist('2026-11-17T11:51:00'));
    await runAutoAssign(TUE_NOON);
    for (const l of [l1, l2]) expect(String((await meta(l._id)).followingUpBy)).toBe(String(b._id));
    expect(a).toBeTruthy();
  });

  it('nobody available at all: leads wait, unowned', async () => {
    const lead = await metaLead(ist('2026-11-17T11:50:00'));
    expect((await runAutoAssign(TUE_NOON)).skipped).toBe('nobody');
    expect((await meta(lead._id)).followingUpBy).toBeNull();
  });

  it("a website lead from someone already chatting on WhatsApp goes to that chat's owner", async () => {
    const [a, b] = [await person('Akash'), await person('Abhijeet')];
    const lead = await websiteLead(ist('2026-11-17T11:50:00'), ['whatsapp_chat', 'consultation']);
    await WhatsAppConversation.collection.insertOne({ _id: `+91${lead.phone}`, owner: b._id, ownerName: 'Abhijeet', messages: [] });
    await runAutoAssign(TUE_NOON);
    expect(await repUser(await web(lead._id))).toBe(String(b._id));
    expect(a).toBeTruthy();
  });
});
