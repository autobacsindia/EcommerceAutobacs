/**
 * Sales alerts from the minute sweep (services/leadAutoAssign/alerts.js):
 *   - a new or moved lead → its owner; many at once (the overnight batch) → ONE alert
 *   - a lead missed by two people → the GTM head, never the admin
 *   - a WhatsApp customer waiting → the chat's owner, once per new message, at most every
 *     30 minutes; a missed call → whoever should call back; unowned → the GTM head
 *   - nothing at night; nothing twice; the customer's first name only, never the full name or number
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: LeadAutoAssignState } = await import('../models/LeadAutoAssignState.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: PhoneCall } = await import('../models/PhoneCall.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { runLeadAutoAssignSweep } = await import('../services/leadAutoAssign/index.js');
const { bundleFor, sendLeadAlerts } = await import('../services/leadAutoAssign/alerts.js');
const { describe: describeLine } = await import('../services/workspacePush/kinds.js');

jest.setTimeout(60000);
const ist = (s) => new Date(`${s}+05:30`);
const at = (hhmm, day = '2026-11-17') => ist(`${day}T${hhmm}:00`); // Tuesday
const ENV = { ...process.env };

let n = 0;
async function person(name, staff = {}, role = 'staff') {
  n += 1;
  return User.create({
    name, email: `al${n}@autobacs.test`, phone: `92000000${String(n).padStart(2, '0')}`, passwordHash: 'x', role,
    ...(role === 'staff' && { staff: { active: true, isHead: false, team: 'sales', subRole: 'executive', ...staff } }),
  });
}
async function metaLead(arrived) {
  n += 1;
  const doc = await MetaLead.create({ sheetKey: `l:${n}`, metaLeadId: `l:${n}`, tab: 'thar', product: 'Thar grill', name: 'Asha Customer', sortAt: arrived, phone: `+9198711${String(n).padStart(5, '0')}` });
  await MetaLead.collection.updateOne({ _id: doc._id }, { $set: { createdAt: arrived } });
  return doc;
}
const websiteLead = (arrived) => {
  n += 1;
  return Lead.create({
    identityKey: `phone:98711${String(n).padStart(5, '0')}`, phone: `98711${String(n).padStart(5, '0')}`, name: 'Ravi Customer',
    sources: [{ type: 'payment_failed', capturedAt: arrived }], primarySource: 'payment_failed', cycleStartedAt: arrived,
  });
};

/** Recorded fakes for both transports. */
function recorder() {
  const pops = [];
  const lines = [];
  return {
    pops, lines,
    deps: {
      send: async (recipients, message) => { pops.push({ to: recipients.map((r) => String(r.userId)), url: recipients[0]?.url, ...message }); return recipients.length; },
      notify: async (rows) => { lines.push(...rows.map((r) => ({ ...r, user: String(r.user) }))); return { written: rows.length }; },
    },
  };
}
const popsFor = (pops, user) => pops.filter((p) => p.to.includes(String(user._id)));

let akash; let abhijeet; let headUser; let admin;
beforeEach(async () => {
  delete process.env.LEAD_AUTO_ASSIGN; // on by default
  await LeadAutoAssignState.create({ _id: 'state', since: ist('2026-11-01T00:00:00') });
  akash = await person('Akash');
  abhijeet = await person('Abhijeet');
  headUser = await person('Head', { isHead: true, subRole: undefined });
  admin = await person('Admin', {}, 'admin');
});
afterEach(async () => { process.env = { ...ENV }; await dbHandler.clearDatabase(); });

describe('leads given to you', () => {
  it('the overnight batch is ONE alert per person at 10 am, with the time to touch them by', async () => {
    for (const t of ['19:10', '21:00', '23:30']) await metaLead(at(t, '2026-11-16'));
    for (const t of ['22:00', '23:00', '23:59']) await websiteLead(at(t, '2026-11-16'));
    const r = recorder();
    expect((await runLeadAutoAssignSweep(at('09:30'), r.deps)).skipped).toBe('closed');
    expect(r.pops).toHaveLength(0);

    await runLeadAutoAssignSweep(at('10:00'), r.deps);
    expect(r.pops).toHaveLength(2);
    for (const u of [akash, abhijeet]) {
      const [pop] = popsFor(r.pops, u);
      expect(pop.title).toBe('3 new leads for you');
      expect(pop.body).toMatch(/by 11:00 am/);
    }
    expect(r.lines).toHaveLength(2);
    expect(r.lines.every((l) => l.kind === 'lead_assigned')).toBe(true);
    expect(popsFor(r.pops, headUser)).toHaveLength(0);
    expect(popsFor(r.pops, admin)).toHaveLength(0);

    await runLeadAutoAssignSweep(at('10:01'), r.deps);
    expect(r.pops).toHaveLength(2); // nothing twice
  });

  it("one lead: who, what and where it opens — the first name only, never the full name or number", async () => {
    const lead = await metaLead(at('11:50'));
    const r = recorder();
    await runLeadAutoAssignSweep(at('12:00'), r.deps);
    expect(r.pops).toEqual([expect.objectContaining({ to: [String(akash._id)], title: 'New Meta lead for you', url: '/team/meta-leads?view=mine' })]);
    expect(r.pops[0].body).toBe('Asha · Meta · Thar grill (thar). Call or message by 12:15 pm, or it moves to the next person.');
    expect(r.lines[0].path).toBe(`/meta-leads/${lead._id}`);
    const all = JSON.stringify([r.pops, r.lines]);
    expect(all).not.toMatch(/Customer|98711/);
  });

  it('a moved lead tells the new owner who did not touch it; missed twice tells the GTM head only', async () => {
    await metaLead(at('11:50'));
    const r = recorder();
    await runLeadAutoAssignSweep(at('12:00'), r.deps);
    await runLeadAutoAssignSweep(at('12:15'), r.deps);
    expect(popsFor(r.pops, abhijeet)).toEqual([expect.objectContaining({ title: 'Lead moved to you: Akash did not touch it' })]);

    await runLeadAutoAssignSweep(at('12:30'), r.deps);
    const headPops = popsFor(r.pops, headUser);
    expect(headPops).toEqual([expect.objectContaining({ title: '1 lead was not touched by two people' })]);
    expect(headPops[0].body).toMatch(/Meta · Thar grill \(thar\) — with Abhijeet/);
    expect(popsFor(r.pops, admin)).toHaveLength(0);
    expect(r.lines.filter((l) => l.kind === 'lead_missed').map((l) => l.user)).toEqual([String(headUser._id)]);
  });

  it('the phone line is written once per person per lead, even a minute later (real notification centre)', async () => {
    const leads = [{ source: 'meta', leadId: String(new mongoose.Types.ObjectId()), owner: akash, product: 'Grill', tab: 'thar', dueAt: at('12:15') }];
    const send = async () => 1;
    await sendLeadAlerts({ assigned: leads }, at('12:00'), { send });
    await sendLeadAlerts({ assigned: leads }, at('12:00'), { send });
    await sendLeadAlerts({ assigned: leads }, at('12:01'), { send });
    expect(await WorkspaceNotification.countDocuments({ user: akash._id, kind: 'lead_assigned' })).toBe(1);
  });

  it('bundle wording (pure)', () => {
    const b = bundleFor([
      { source: 'meta', leadId: 'a', product: 'Grill', tab: 'thar', dueAt: at('11:00') },
      { source: 'website', leadId: 'b', primarySource: 'consultation', dueAt: at('10:15'), fromName: 'Nizam' },
    ], at('10:00'));
    expect(b.title).toBe('2 new leads for you (1 moved from others)');
    expect(b.text).toBe('1 Meta lead, 1 website lead. Call or message by 10:15 am, or it moves to the next person.');
    expect(b.url).toBe('/team/sales-inbox');
  });

  it('the phone opens only a lead screen or the leads tab', () => {
    expect(describeLine({ kind: 'lead_assigned', path: '/leads/0123456789abcdef01234567', title: 't' }).path).toBe('/leads/0123456789abcdef01234567');
    expect(describeLine({ kind: 'lead_assigned', path: 'https://evil.example', title: 't' }).path).toBe('/leads');
    expect(describeLine({ kind: 'chat_waiting', title: 't' }).group).toBe('leads');
  });
});

describe('customers waiting', () => {
  const chat = (owner, lastInboundAt, extra = {}) => WhatsAppConversation.collection.insertOne({
    _id: `+9197000${String(n += 1).padStart(5, '0')}`, needsHuman: true, owner: owner?._id ?? null, ownerName: owner?.name ?? '',
    lastInboundAt, lastMessageAt: lastInboundAt, hiddenAt: null, needsHumanAlertedAt: null, messages: [], expiresAt: new Date(Date.now() + 864e5), ...extra,
  });

  it('a WhatsApp chat handed to the team: its owner, once per new message, at most every 30 minutes', async () => {
    const { insertedId } = await chat(akash, at('11:58'));
    await chat(abhijeet, at('11:59'), { needsHuman: false }); // a person already replied
    const r = recorder();
    await runLeadAutoAssignSweep(at('12:00'), r.deps);
    expect(r.pops).toEqual([expect.objectContaining({ to: [String(akash._id)], title: 'A WhatsApp customer is waiting for you' })]);

    await runLeadAutoAssignSweep(at('12:01'), r.deps);
    expect(r.pops).toHaveLength(1); // no new message: nothing

    await WhatsAppConversation.updateOne({ _id: insertedId }, { lastInboundAt: at('12:10'), lastMessageAt: at('12:10') });
    await runLeadAutoAssignSweep(at('12:11'), r.deps);
    expect(r.pops).toHaveLength(1); // a new message, but within 30 minutes of the last alert

    await runLeadAutoAssignSweep(at('12:31'), r.deps);
    expect(r.pops).toHaveLength(2); // 30 minutes on: the waiting customer is told again
  });

  it('a chat with no owner goes to the GTM head; a message at night is told at 10 am', async () => {
    await chat(null, at('23:00', '2026-11-16'));
    const r = recorder();
    await runLeadAutoAssignSweep(at('23:01', '2026-11-16'), r.deps);
    expect(r.pops).toHaveLength(0);
    await runLeadAutoAssignSweep(at('10:00'), r.deps);
    expect(r.pops).toEqual([expect.objectContaining({ to: [String(headUser._id)] })]);
  });

  it('a missed call: whoever should call back, once; nobody named → the GTM head; answered calls never', async () => {
    const call = (id, status, owner) => PhoneCall.create({
      _id: `exotel:${id}`, provider: 'exotel', callId: id, status, startedAt: at('11:40'),
      callback: { needed: status !== 'answered', owner: owner?._id ?? null, ownerName: owner?.name ?? '' },
    });
    await call('1', 'missed', abhijeet);
    await call('2', 'missed', null);
    await call('3', 'answered', akash);
    const r = recorder();
    await runLeadAutoAssignSweep(at('12:00'), r.deps);
    expect(popsFor(r.pops, abhijeet)).toEqual([expect.objectContaining({ title: 'Missed call: please call back' })]);
    expect(popsFor(r.pops, headUser)).toHaveLength(1);
    expect(popsFor(r.pops, akash)).toHaveLength(0);
    await runLeadAutoAssignSweep(at('12:01'), r.deps);
    expect(r.pops).toHaveLength(2);
  });

  it('missed calls are told with the lead hand-out OFF too, once, in office hours, also when the caller hung up first', async () => {
    process.env.LEAD_AUTO_ASSIGN = 'off';
    const call = (id, status, startedAt) => PhoneCall.create({
      _id: `exotel:${id}`, provider: 'exotel', callId: id, status, startedAt, callback: { needed: true, owner: abhijeet._id },
    });
    await call('off1', 'missed', at('08:00'));
    await call('off2', 'ringing', at('08:05')); // hung up in the greeting: no final report
    const r = recorder();
    expect((await runLeadAutoAssignSweep(at('08:30'), r.deps)).waiting.calls).toHaveLength(0);
    const runs = await Promise.all([runLeadAutoAssignSweep(at('10:00'), r.deps), runLeadAutoAssignSweep(at('10:00'), r.deps)]);
    expect(runs.every((x) => x.skipped === 'off')).toBe(true);
    expect(runs.flatMap((x) => x.waiting.calls)).toHaveLength(2);
    await call('off3', 'ringing', at('10:01')); // still ringing now: not missed yet
    expect((await runLeadAutoAssignSweep(at('10:02'), r.deps)).waiting.calls).toHaveLength(0);
  });
});
